import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import type { RelativePathString } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActivityIndicator, Animated, Keyboard, LayoutAnimation, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import type { ComponentProps } from 'react';
import * as Clipboard from 'expo-clipboard';
import { Defs, LinearGradient, Rect, Stop, Svg } from 'react-native-svg';
import { colors, spacing, typography } from '@still-alive/tokens';
import { useAi } from '../../application/ai/ai-provider';
import { createChatId, useChatHistory } from '../../application/ai/chat-history-provider';
import { useKnowledge } from '../../application/knowledge/knowledge-provider';
import { withoutMusicShares } from '../../application/music-share';
import { useAppState } from '../../application/state/app-state';
import type { KnowledgeHit } from '../../features/ai/domain/knowledge-types';
import type { AiChatMessage, AiChatMessageReference, AiConversation, AiConversationSource, AiMessage, AiReasoningEffort } from '../../infrastructure/ai/ai-types';
import { AI_REASONING_EFFORTS, isAiRequestError } from '../../infrastructure/ai/ai-types';
import { AI_REASONING_EFFORT_HINTS, AI_REASONING_EFFORT_LABELS, aiErrorMessage, formatRelativeTime, formatTokens, isOutputTruncated } from '../ai/ai-copy';
import { parseActionProposals, prepareAction } from '../../features/ai/domain/app-actions';
import { packHistory, profileContextBudget } from '../../features/ai/domain/context-budget';
import { buildCompactionMessages, normalizeSummary, planCompaction, summaryHistoryMessage, SUMMARY_MAX_TOKENS } from '../../features/ai/domain/history-compaction';
import type { CompactionPlan } from '../../features/ai/domain/history-compaction';
import { estimateTokens, stripMarkdown } from '../../features/ai/domain/knowledge-types';
import type { PreparedAiAction } from '../../features/ai/domain/app-actions';
import { personDisplayName } from '../people/person-profile';
import type { LedgerTransaction } from '@still-alive/types';
import MarkdownView from '../journal/markdown-view.dom';
import { ToolPageHeader, ToolPageHeaderAction } from '../../shared/components/tool-page-header';
import { AppKeyboardAvoidingView } from '../../shared/components/app-keyboard-avoiding-view';
import { DraggableBottomSheet } from '../../shared/components/draggable-bottom-sheet';
import { feedback } from '../../shared/feedback';
import { createThemedStyles, editorTheme, floatingShadow, PRESS_BUTTON, PRESS_ROW, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { DESKTOP_SECONDARY_RAIL_WIDTH } from '../../shared/theme/desktop-layout';
import { DesktopSplitPane } from '../../application/components/desktop-split-pane';
import { DesktopContextMenu } from '../../shared/components/desktop-context-menu';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';
import { useVoiceDictation } from '../../application/voice-input/use-voice-dictation';
import { useVoiceModel } from '../../application/voice-input/voice-model-provider';
import { composeTextDictation, createTextDictationSnapshot } from '../../application/voice-input/text-dictation';
import type { TextDictationSnapshot } from '../../application/voice-input/text-dictation';
import VoiceInputButton from '../../shared/components/voice-input-button';
import { fillVoiceWaveform } from '../../shared/core/voice-waveform';

const SUGGESTIONS = ['我最常和谁见面？', '今年花了多少？', '我最近在听什么？', '下个月谁过生日？'];
const HOLD_TO_TALK_CANCEL_DISTANCE = 56;
const HOLD_TO_TALK_WAVE_BARS = 38;
const DESKTOP_VOICE_WAVE_BARS = 64;

interface FailureState {
  question: string;
  text: string;
}

interface ExecutedReceipt {
  rawMatch: string;
  status: 'executed' | 'reverted';
  title: string;
  fields: Record<string, string>;
}

const EXECUTED_RECEIPT_PATTERN = /(?:^|\n+)（(已执行|已撤销) · ([^：\n]+)：([^\n）]+)）/gu;
const IGNORED_ACTION_PATTERN = /(?:^|\n+)（已忽略这个操作）/gu;

function extractExecutedReceipts(text: string): { bodyText: string; receipts: ExecutedReceipt[]; dismissed: boolean } {
  const receipts: ExecutedReceipt[] = [];
  let dismissed = false;
  let bodyText = text.replace(EXECUTED_RECEIPT_PATTERN, (rawMatch, stateText: string, title: string, summary: string) => {
    const fields: Record<string, string> = {};
    for (const part of summary.split('，')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const spaceIndex = trimmed.indexOf(' ');
      if (spaceIndex > 0) fields[trimmed.slice(0, spaceIndex)] = trimmed.slice(spaceIndex + 1).trim();
    }
    receipts.push({
      rawMatch,
      status: stateText === '已撤销' ? 'reverted' : 'executed',
      title: title.trim(),
      fields,
    });
    return '';
  });
  bodyText = bodyText.replace(IGNORED_ACTION_PATTERN, () => {
    dismissed = true;
    return '';
  });
  return { bodyText: bodyText.replace(/\n{3,}/gu, '\n\n').trim(), receipts, dismissed };
}

function ledgerCategoryIcon(category: string): ComponentProps<typeof SymbolView>['name'] {
  if (category === '餐饮') return { android: 'restaurant', ios: 'fork.knife', web: 'restaurant' };
  if (category === '交通') return { android: 'directions_car', ios: 'car.fill', web: 'directions_car' };
  if (category === '购物') return { android: 'shopping_bag', ios: 'bag.fill', web: 'shopping_bag' };
  if (category === '居住') return { android: 'home', ios: 'house.fill', web: 'home' };
  if (category === '娱乐') return { android: 'sports_esports', ios: 'gamecontroller.fill', web: 'sports_esports' };
  if (category === '医疗') return { android: 'medical_services', ios: 'cross.case.fill', web: 'medical_services' };
  if (category === '教育') return { android: 'school', ios: 'book.fill', web: 'school' };
  return { android: 'receipt_long', ios: 'doc.text.fill', web: 'receipt_long' };
}

function receiptToolIcon(title: string): ComponentProps<typeof SymbolView>['name'] {
  if (title.includes('记录')) return { android: 'edit_note', ios: 'square.and.pencil', web: 'edit_note' };
  if (title.includes('人物')) return { android: 'person_add', ios: 'person.badge.plus', web: 'person_add' };
  if (title.includes('记住')) return { android: 'bookmark', ios: 'bookmark.fill', web: 'bookmark' };
  return { android: 'location_on', ios: 'mappin.and.ellipse', web: 'location_on' };
}

function stripMarkdownPreview(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]+\)/gu, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/gu, '$1')
    .replace(/[#>*_`~]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function toSource(hit: KnowledgeHit): AiConversationSource {
  return {
    citationId: hit.citationId,
    title: hit.title,
    route: hit.route,
    dayKey: hit.dayKey ?? null,
    personNames: hit.persons.map((person) => person.name),
    snippet: hit.bodyText,
    origin: hit.sourceKind === 'person' || hit.sourceKind === 'person_event' ? 'people' : 'me',
  };
}

function structuredFactRoute(fact: { label: string; source: { kind: string; id: string } | null }): string {
  if (fact.source) {
    if (fact.source.kind === 'person') return `/person/${fact.source.id}`;
    if (fact.source.kind === 'post') return `/post/${fact.source.id}`;
    if (fact.source.kind === 'excerpt') return '/excerpts';
    if (fact.source.kind === 'music') return '/music-box';
  }
  if (fact.label.includes('生日')) return '/profile';
  if (fact.label.startsWith('账本') || fact.label === '结余' || fact.label.startsWith('支出分类')) return '/ledger';
  return '';
}

function createMessage(input: Pick<AiChatMessage, 'conversationId' | 'role' | 'text' | 'question'> & Partial<Pick<AiChatMessage, 'failed' | 'memoryCount' | 'inputTokens' | 'sources' | 'reference'>>): AiChatMessage {
  return {
    id: createChatId('ai_message'),
    conversationId: input.conversationId,
    role: input.role,
    text: input.text,
    question: input.question,
    failed: input.failed ?? false,
    memoryCount: input.memoryCount ?? 0,
    inputTokens: input.inputTokens ?? null,
    sources: input.sources ?? [],
    reference: input.reference ?? null,
    createdAt: new Date().toISOString(),
  };
}

const CITATION_GROUP_PATTERN = /[\[［【（(][SKC]\d+(?:[、,，;；\s]+[SKC]\d+)*[\]］】）)]/gu;

/** 发回模型时只用可见正文，操作提案代码块不重复送回。 */
function toHistoryMessage(message: AiChatMessage): AiMessage {
  const visible = parseActionProposals(message.text).visibleText;
  // 历史回答里的编号属于上一轮资料，重发时编号会重排；留着会让模型把旧编号当成这一轮的来源。
  return { role: message.role, content: message.role === 'assistant' ? visible.replace(CITATION_GROUP_PATTERN, '') : visible };
}

/** 当前这一问会作为 prompt 的最后一条重发；历史末尾相同的一条要去掉，否则同一句话会连着出现两遍。 */
function dropTrailingQuestion(messages: AiChatMessage[], question: string): AiChatMessage[] {
  const last = messages[messages.length - 1];
  return last && last.role === 'user' && last.text === question ? messages.slice(0, -1) : messages;
}

/** 只展示回答里真正引用到的来源；模型没写编号时最多退回展示前 8 条检索来源。 */
function citedSourceIds(text: string): Set<string> {
  const ids = new Set<string>();
  for (const group of text.match(CITATION_GROUP_PATTERN) ?? []) {
    for (const id of group.match(/[SK]\d+/gu) ?? []) ids.add(id);
  }
  return ids;
}

function dayBucket(iso: string, now = Date.now()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '更早';
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const diffDays = Math.floor((startOfToday.getTime() - new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()) / 86_400_000);
  if (diffDays <= 0) return '今天';
  if (diffDays === 1) return '昨天';
  if (diffDays <= 7) return '过去 7 天';
  return '更早';
}

export default function AiChatScreen() {
  const router = useRouter();
  const desktop = isDesktopShell();
  const canHoldToTalk = !desktop && Platform.OS !== 'web';
  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ ask?: string; postId?: string; auto?: string }>();
  const ai = useAi();
  const chat = useChatHistory();
  const knowledge = useKnowledge();
  const { checkInToday, createLedgerTransaction, createPerson, deleteLedgerTransaction, ledgerTransactions, people, posts, ready: appReady, savePost, today, todayCheckIn } = useAppState();
  const scrollRef = useRef<ScrollView>(null);
  const autoFollowRef = useRef(true);
  const scrollMetricsRef = useRef({ contentHeight: 0, viewportHeight: 0, offsetY: 0 });
  const abortRef = useRef<AbortController | null>(null);
  const autoStartedRef = useRef(false);
  /** 这次从记录页发起的对话；从历史切到别的对话后就不再带这条记录的上下文。 */
  const pinnedConversationIdRef = useRef<string | null>(null);
  const extractingMemoryRef = useRef(false);
  const executedLedgerIdsRef = useRef<Map<string, string>>(new Map());
  const [input, setInput] = useState('');
  const [thinking, setThinking] = useState(false);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [failure, setFailure] = useState<FailureState | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyCollapsed, setHistoryCollapsed] = useState(false);
  const [historyMenu, setHistoryMenu] = useState<{ conversationId: string; title: string; x: number; y: number } | null>(null);
  const [effortOpen, setEffortOpen] = useState(false);
  const [effortOverride, setEffortOverride] = useState<AiReasoningEffort | null>(null);
  const [pendingMemoryBatch, setPendingMemoryBatch] = useState<number | null>(null);
  const [actionState, setActionState] = useState<Record<string, { status: 'running' | 'error'; error?: string }>>({});
  const [expandedSources, setExpandedSources] = useState<Record<string, boolean>>({});
  const [citationPreview, setCitationPreview] = useState<{ citationId: string; source: AiConversationSource | null } | null>(null);
  const [voiceMode, setVoiceMode] = useState(false);
  const [voiceModePreparing, setVoiceModePreparing] = useState(false);
  const [voiceHolding, setVoiceHolding] = useState(false);
  const [voiceCancelArmed, setVoiceCancelArmed] = useState(false);
  const inputRef = useRef<TextInput>(null);
  const inputSelectionRef = useRef<{ start: number; end: number }>({ start: 0, end: 0 });
  const inputSelectionKnownRef = useRef(false);
  const voiceSnapshotRef = useRef<TextDictationSnapshot | null>(null);
  const voiceCommittedRef = useRef(false);
  const voicePhaseRef = useRef<'idle' | 'preparing' | 'listening' | 'finishing'>('idle');
  const holdToSendRef = useRef(false);
  const holdFinalRef = useRef<string | null>(null);
  const holdStartRef = useRef<Promise<boolean> | null>(null);
  const [forcedSelection, setForcedSelection] = useState<{ start: number; end: number } | null>(null);
  const voiceModel = useVoiceModel();
  const voiceDictation = useVoiceDictation({
    onFinal: (finalText) => {
      voiceCommittedRef.current = true;
      holdFinalRef.current = finalText;
      if (holdToSendRef.current) {
        return;
      }
      const snapshot = voiceSnapshotRef.current;
      if (!snapshot) {
        setInput(finalText);
        return;
      }
      const committed = composeTextDictation(snapshot, finalText);
      setInput(committed.value);
      inputSelectionRef.current = { start: committed.caret, end: committed.caret };
      setForcedSelection({ start: committed.caret, end: committed.caret });
      requestAnimationFrame(() => inputRef.current?.focus());
    },
  });
  const voiceActive = voiceDictation.phase !== 'idle';
  const showDesktopVoiceOverlay = desktop && (voiceDictation.phase === 'listening' || voiceDictation.phase === 'finishing');

  useEffect(() => {
    if (voiceDictation.phase === 'preparing') voiceCommittedRef.current = false;
    const previous = voicePhaseRef.current;
    if (voiceDictation.phase === 'idle' && previous !== 'idle') {
      if (!voiceCommittedRef.current && voiceSnapshotRef.current && (previous === 'listening' || previous === 'finishing')) {
        const snapshot = voiceSnapshotRef.current;
        inputSelectionRef.current = { start: snapshot.start, end: snapshot.end };
        setForcedSelection({ start: snapshot.start, end: snapshot.end });
        requestAnimationFrame(() => inputRef.current?.focus());
      }
      voiceSnapshotRef.current = null;
    }
    voicePhaseRef.current = voiceDictation.phase;
  }, [voiceDictation.phase]);

  useEffect(() => {
    if (!forcedSelection) return;
    const timer = setTimeout(() => setForcedSelection(null), 200);
    return () => clearTimeout(timer);
  }, [forcedSelection]);

  useEffect(() => {
    if (!showDesktopVoiceOverlay) return;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      voiceDictation.cancel();
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [showDesktopVoiceOverlay, voiceDictation.cancel]);

  const startVoiceDictation = () => {
    if (voiceDictation.busy || thinking) return;
    inputRef.current?.blur();
    voiceSnapshotRef.current = createTextDictationSnapshot(input, inputSelectionKnownRef.current ? inputSelectionRef.current : null);
    voiceCommittedRef.current = false;
    Keyboard.dismiss();
    void voiceDictation.start();
  };

  const enterVoiceMode = async (): Promise<void> => {
    if (thinking || voiceModePreparing || voiceDictation.busy) return;
    if (!canHoldToTalk) {
      startVoiceDictation();
      return;
    }
    Keyboard.dismiss();
    setVoiceModePreparing(true);
    try {
      // 首次使用先复用现有模型弹层；下载成功后再切换到按住说话。
      const ready = await voiceModel.ensureReady();
      if (ready) setVoiceMode(true);
    } finally {
      setVoiceModePreparing(false);
    }
  };

  const exitVoiceMode = () => {
    if (voiceDictation.busy) voiceDictation.cancel();
    holdStartRef.current = null;
    setVoiceHolding(false);
    setVoiceCancelArmed(false);
    setVoiceMode(false);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const ensureIndexed = knowledge.ensureIndexed;
  const effortProvider = ai.defaultProvider;
  const supportsReasoningEffort = Boolean(ai.enabled && effortProvider && effortProvider.kind !== 'anthropic');
  const defaultEffort: AiReasoningEffort = effortProvider?.reasoningEffort ?? 'off';
  const activeEffort: AiReasoningEffort = effortOverride ?? defaultEffort;
  const effortActive = activeEffort !== 'off';
  const pinnedChars = profileContextBudget(effortProvider).pinnedChars;

  /**
   * 「问问这条记录」的置顶上下文：带上日期和地点，正文按预算截断并明确告诉模型被截断了，
   * 免得模型拿到半截正文还以为那就是全部。正文走 stripMarkdown，和索引时的读法保持一致。
   * 同时生成展示在消息气泡里的引用摘要。
   */
  const pinnedRecord = useMemo(() => {
    if (!params.postId) return null;
    const post = posts.find((item) => item.id === params.postId);
    if (!post) return null;
    const text = withoutMusicShares(post.bodyMarkdown);
    const body = stripMarkdown(text);
    const truncated = body.length > pinnedChars;
    const header = `[${post.dayKey}]${post.locationName?.trim() ? ` ${post.locationName.trim()}` : ''}`;
    const preview = stripMarkdownPreview(text);
    const reference: AiChatMessageReference = { kind: 'post', id: post.id, dayKey: post.dayKey, title: preview.length > 80 ? `${preview.slice(0, 80)}…` : preview };
    return { context: `${header}\n${truncated ? body.slice(0, pinnedChars) : body}`, postId: post.id, truncated, reference };
  }, [params.postId, pinnedChars, posts]);

  useEffect(() => {
    if (params.ask?.trim()) setInput(params.ask);
  }, [params.ask]);

  useEffect(() => {
    if (!ai.enabled) return;
    void ensureIndexed().catch(() => undefined);
  }, [ai.enabled, ensureIndexed]);

  useEffect(() => () => { abortRef.current?.abort(); }, []);

  const scrollToEnd = useCallback(() => {
    requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
  }, []);

  const updateScrollTracking = useCallback((next: Partial<{ contentHeight: number; viewportHeight: number; offsetY: number }>) => {
    const metrics = { ...scrollMetricsRef.current, ...next };
    scrollMetricsRef.current = metrics;
    if (metrics.viewportHeight <= 0 || metrics.contentHeight <= metrics.viewportHeight) {
      autoFollowRef.current = true;
      setShowScrollToBottom(false);
      return;
    }
    const distanceFromBottom = metrics.contentHeight - (metrics.offsetY + metrics.viewportHeight);
    autoFollowRef.current = distanceFromBottom <= 80;
    setShowScrollToBottom(distanceFromBottom > 140);
  }, []);

  /** 把装不下的旧对话压成摘要存回会话；失败就返回 null，让本次请求按未压缩的历史继续。 */
  const runCompaction = useCallback(async (conversationId: string, plan: CompactionPlan, previousSummary: string | null, signal?: AbortSignal): Promise<string | null> => {
    let summary = previousSummary;
    let coversId: string | null = null;
    for (const step of plan.steps) {
      const result = await ai.chat(buildCompactionMessages({ previousSummary: summary, messages: step.messages }), {
        taskId: 'chat.compact',
        maxOutputTokens: SUMMARY_MAX_TOKENS,
        temperature: 0.2,
        reasoningEffort: 'off',
        signal,
      });
      const next = normalizeSummary(result.text);
      if (!next) return null;
      summary = next;
      coversId = step.throughId;
    }
    if (!summary || !coversId) return null;
    await chat.setSummary(conversationId, summary, coversId);
    return summary;
  }, [ai, chat]);

  /**
   * 组织本次请求的对话历史：先按预算装最近的消息，装不下的旧消息够多时压成摘要，
   * 再把摘要放在历史最前面。已经压缩过的消息由 summaryCoversId 排除。
   */
  const buildHistory = useCallback(async (source: AiChatMessage[], conversation: AiConversation | null, signal?: AbortSignal): Promise<AiMessage[]> => {
    const budget = profileContextBudget(ai.defaultProvider);
    const usable = source.filter((message) => !message.failed);
    const coveredIndex = conversation?.summaryCoversId ? usable.findIndex((message) => message.id === conversation.summaryCoversId) : -1;
    const live = coveredIndex >= 0 ? usable.slice(coveredIndex + 1) : usable;
    const mapped = live.map(toHistoryMessage);
    let summary = conversation?.summary ?? null;
    const summaryTokens = summary ? estimateTokens(summary) + 4 : 0;
    const packed = packHistory(mapped, Math.max(0, budget.historyTokens - summaryTokens));
    const droppedCount = mapped.length - packed.length;
    // 预算不够时可能只剩一条 AI 回答：没有对应的问题，容易让模型把上个回答当成这轮的上下文。
    while (packed.length && packed[0]?.role === 'assistant') packed.shift();
    if (conversation && droppedCount > 0) {
      const dropped = live.slice(0, droppedCount).map((message) => ({ id: message.id, message: toHistoryMessage(message) }));
      const plan = planCompaction({ dropped, historyTokens: budget.historyTokens });
      if (plan) {
        const compacted = await runCompaction(conversation.id, plan, summary, signal).catch(() => null);
        if (compacted) summary = compacted;
      }
    }
    return summary ? [summaryHistoryMessage(summary), ...packed] : packed;
  }, [ai.defaultProvider?.contextTier, ai.defaultProvider?.modelId, ai.defaultProvider?.modelsJson, runCompaction]);

  const send = useCallback(async (question: string, options?: { saveQuestion?: boolean; fresh?: boolean; fromVoice?: boolean }) => {
    const trimmed = question.trim();
    if (!trimmed || thinking || (voiceDictation.busy && !options?.fromVoice)) return;
    if (!ai.enabled) {
      feedback.alert('AI 功能未启用', '请先在设置里启用并添加服务商。');
      return;
    }
    const activeConversation = chat.activeConversation;
    const startsConversation = Boolean(options?.fresh) || !activeConversation;
    const anchor = startsConversation || pinnedConversationIdRef.current === activeConversation?.id ? pinnedRecord : null;
    autoFollowRef.current = true;
    setShowScrollToBottom(false);
    setFailure(null);
    setInput('');
    setThinking(true);
    setPendingMemoryBatch(null);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const conversation = startsConversation ? await chat.start(trimmed) : activeConversation;
      if (startsConversation && anchor) pinnedConversationIdRef.current = conversation.id;
      if (options?.saveQuestion !== false) await chat.append(createMessage({ conversationId: conversation.id, role: 'user', text: trimmed, question: trimmed, ...(anchor ? { reference: anchor.reference } : {}) }));
      scrollToEnd();
      const history = startsConversation ? [] : await buildHistory(options?.saveQuestion === false ? dropTrailingQuestion(chat.messages, trimmed) : chat.messages, conversation, controller.signal);
      const { messages: promptMessages, result, coreMemories, recalledMemories } = await knowledge.buildChatMessages({ question: trimmed, history, now: new Date(), ...(anchor ? { pinnedContext: anchor.context, pinnedPostId: anchor.postId, pinnedTruncated: anchor.truncated } : {}) });
      const answer = await ai.chat(promptMessages, { taskId: 'chat.answer', maxOutputTokens: 1200, temperature: 0.65, ...(supportsReasoningEffort ? { reasoningEffort: activeEffort } : {}), signal: controller.signal });
      if (isOutputTruncated(answer.finishReason)) feedback.notice('回答被输出上限截断，可能没写完');
      const memoryCount = coreMemories.length + recalledMemories.length;
      const structuredSources: AiConversationSource[] = result.structured.facts.map((fact) => ({
        citationId: fact.citationId,
        title: `${fact.label}：${fact.value}`,
        route: structuredFactRoute(fact),
        dayKey: null,
        personNames: [],
        snippet: fact.value,
        origin: fact.source?.kind === 'person' ? 'people' : 'me',
      }));
      const sources = [...structuredSources, ...result.hits.map(toSource)];
      await chat.append(createMessage({ conversationId: conversation.id, role: 'assistant', text: answer.text.trim(), question: trimmed, memoryCount, inputTokens: answer.usage.inputTokens, sources }));
      scrollToEnd();
      void knowledge.markMemoriesUsed([...coreMemories.map((item) => item.id), ...recalledMemories.map((hit) => hit.item.id)]).catch(() => undefined);
      if (knowledge.autoExtract && knowledge.memoryEnabled && !extractingMemoryRef.current) {
        extractingMemoryRef.current = true;
        const sourcesSummary = [result.structured.renderedText, result.hits.map((hit) => `${hit.title}：${hit.bodyText}`).join('\n\n')].filter((part) => part.trim()).join('\n\n');
        void knowledge.extractMemories({ question: trimmed, answer: answer.text, sourcesSummary }).then((count) => {
          if (count > 0) setPendingMemoryBatch(count);
        }).catch(() => undefined).finally(() => { extractingMemoryRef.current = false; });
      }
    } catch (cause) {
      if (!(isAiRequestError(cause) && cause.code === 'cancelled')) setFailure({ question: trimmed, text: aiErrorMessage(cause) });
      scrollToEnd();
    } finally {
      setThinking(false);
      abortRef.current = null;
    }
  }, [activeEffort, ai, buildHistory, chat, knowledge, pinnedRecord, scrollToEnd, supportsReasoningEffort, thinking, voiceDictation.busy]);

  const regenerate = useCallback(async (message: AiChatMessage) => {
    const question = message.question.trim();
    if (thinking || !ai.enabled || !question) return;
    const index = chat.messages.findIndex((item) => item.id === message.id);
    const before = dropTrailingQuestion(chat.messages.slice(0, index < 0 ? 0 : index), question);
    autoFollowRef.current = true;
    setShowScrollToBottom(false);
    setFailure(null);
    setThinking(true);
    setPendingMemoryBatch(null);
    setActionState((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith(`${message.id}:`))));
    const controller = new AbortController();
    abortRef.current = controller;
    const anchor = pinnedRecord && pinnedConversationIdRef.current === chat.activeConversation?.id ? pinnedRecord : null;
    try {
      const history = chat.activeConversation ? await buildHistory(before, chat.activeConversation, controller.signal) : [];
      const { messages: promptMessages, result, coreMemories, recalledMemories } = await knowledge.buildChatMessages({ question, history, now: new Date(), ...(anchor ? { pinnedContext: anchor.context, pinnedPostId: anchor.postId, pinnedTruncated: anchor.truncated } : {}) });
      const answer = await ai.chat(promptMessages, { taskId: 'chat.answer', maxOutputTokens: 1200, temperature: 0.65, ...(supportsReasoningEffort ? { reasoningEffort: activeEffort } : {}), signal: controller.signal });
      if (isOutputTruncated(answer.finishReason)) feedback.notice('回答被输出上限截断，可能没写完');
      const memoryCount = coreMemories.length + recalledMemories.length;
      const structuredSources: AiConversationSource[] = result.structured.facts.map((fact) => ({
        citationId: fact.citationId,
        title: `${fact.label}：${fact.value}`,
        route: structuredFactRoute(fact),
        dayKey: null,
        personNames: [],
        snippet: fact.value,
        origin: fact.source?.kind === 'person' ? 'people' : 'me',
      }));
      const sources = [...structuredSources, ...result.hits.map(toSource)];
      await chat.update({ ...message, text: answer.text.trim(), question, failed: false, memoryCount, inputTokens: answer.usage.inputTokens, sources });
      scrollToEnd();
      void knowledge.markMemoriesUsed([...coreMemories.map((item) => item.id), ...recalledMemories.map((hit) => hit.item.id)]).catch(() => undefined);
    } catch (cause) {
      if (!(isAiRequestError(cause) && cause.code === 'cancelled')) setFailure({ question, text: aiErrorMessage(cause) });
      scrollToEnd();
    } finally {
      setThinking(false);
      abortRef.current = null;
    }
  }, [activeEffort, ai, buildHistory, chat, knowledge, pinnedRecord, scrollToEnd, supportsReasoningEffort, thinking]);

  useEffect(() => {
    if (params.auto !== '1' || autoStartedRef.current || !ai.enabled || !chat.loaded) return;
    // 记录还没进应用状态就先等：直接发出去的话「这条记录」的上下文会缺一半。
    if (params.postId && !pinnedRecord && !appReady) return;
    const question = params.ask?.trim();
    if (!question) return;
    autoStartedRef.current = true;
    void send(question, { fresh: true });
  }, [ai.enabled, appReady, chat.loaded, params.ask, params.auto, params.postId, pinnedRecord, send]);

  const stop = () => {
    abortRef.current?.abort();
    setThinking(false);
  };

  const sendDesktopVoice = async (): Promise<void> => {
    if (voiceDictation.phase !== 'listening' || !ai.enabled) return;
    const snapshot = voiceSnapshotRef.current;
    voiceCommittedRef.current = true;
    holdToSendRef.current = true;
    holdFinalRef.current = null;
    try {
      await voiceDictation.stop();
    } finally {
      holdToSendRef.current = false;
    }
    const finalText = (holdFinalRef.current ?? '').trim();
    holdFinalRef.current = null;
    if (!finalText) return;
    const question = (snapshot ? composeTextDictation(snapshot, finalText).value : finalText).trim();
    if (question) void send(question, { fromVoice: true });
  };

  const startHoldToTalk = () => {
    if (thinking || voiceDictation.busy || voiceHolding || holdToSendRef.current) return;
    voiceCommittedRef.current = false;
    voiceSnapshotRef.current = createTextDictationSnapshot(input, inputSelectionKnownRef.current ? inputSelectionRef.current : null);
    holdFinalRef.current = null;
    setVoiceCancelArmed(false);
    setVoiceHolding(true);
    holdStartRef.current = voiceDictation.start();
  };

  const finishHoldToTalk = async (cancelled: boolean): Promise<void> => {
    setVoiceCancelArmed(false);
    if (cancelled) {
      voiceDictation.cancel();
      holdStartRef.current = null;
      setVoiceHolding(false);
      return;
    }
    const started = holdStartRef.current ? await holdStartRef.current : false;
    holdStartRef.current = null;
    if (!started) {
      setVoiceHolding(false);
      return;
    }
    holdFinalRef.current = null;
    await voiceDictation.stop();
    const finalText = (holdFinalRef.current ?? '').trim();
    holdFinalRef.current = null;
    if (!finalText) {
      setVoiceHolding(false);
      return;
    }
    setVoiceMode(false);
    setVoiceHolding(false);
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const startNewConversation = () => {
    if (thinking) stop();
    void chat.open(null).catch(() => undefined);
    autoFollowRef.current = true;
    setShowScrollToBottom(false);
    setEffortOverride(null);
    setFailure(null);
    setPendingMemoryBatch(null);
    setInput('');
  };

  const openSource = (source: AiConversationSource) => {
    if (source.route.startsWith('/')) router.push(source.route as RelativePathString);
    else feedback.alert('这条来源暂不支持跳转', '可以在对应页面里查看。');
  };

  const openCitationPreview = useCallback((message: AiChatMessage, citationId: string) => {
    const matched = message.sources.find((item) => item.citationId === citationId) ?? null;
    if (!matched && /^C\d+$/u.test(citationId)) {
      router.push('/ai-memory' as RelativePathString);
      return;
    }
    setCitationPreview({ citationId, source: matched });
  }, [router]);

  const toggleSourcesExpanded = useCallback((messageId: string) => {
    LayoutAnimation.configureNext({
      duration: 200,
      create: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
      update: { type: LayoutAnimation.Types.easeInEaseOut },
      delete: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
    });
    setExpandedSources((current) => ({ ...current, [messageId]: !current[messageId] }));
  }, []);

  const findLedgerTransactionForReceipt = useCallback((messageId: string, receipt: ExecutedReceipt): LedgerTransaction | null => {
    const trackedId = executedLedgerIdsRef.current.get(messageId);
    if (trackedId) {
      const tracked = ledgerTransactions.find((item) => item.id === trackedId);
      if (tracked) return tracked;
    }
    const targetType = receipt.fields['类型'] === '收入' ? 'income' : 'expense';
    const rawAmount = receipt.fields['金额']?.replace(/^¥/, '') ?? '';
    const parsedAmount = Number(rawAmount);
    const amountCents = Number.isFinite(parsedAmount) ? Math.round(parsedAmount * 100) : null;
    const category = receipt.fields['分类'] ?? '';
    const dayKey = receipt.fields['日期'] ?? '';
    const note = receipt.fields['备注'] ?? null;
    const matches = ledgerTransactions.filter((item) => (
      item.type === targetType
      && (amountCents === null || item.amountCents === amountCents)
      && (!category || item.category === category)
      && (!dayKey || item.dayKey === dayKey)
      && (note ? item.note === note : true)
    ));
    return matches.sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0] ?? null;
  }, [ledgerTransactions]);

  const editReceiptTransaction = useCallback((message: AiChatMessage, receipt: ExecutedReceipt) => {
    const transaction = findLedgerTransactionForReceipt(message.id, receipt);
    if (!transaction) {
      feedback.notice('未找到对应账单，可能已被删除');
      return;
    }
    router.push({ pathname: '/ledger', params: { editId: transaction.id } } as never);
  }, [findLedgerTransactionForReceipt, router]);

  const revertReceiptTransaction = useCallback((message: AiChatMessage, receipt: ExecutedReceipt) => {
    const transaction = findLedgerTransactionForReceipt(message.id, receipt);
    if (!transaction) {
      feedback.notice('未找到对应账单，可能已被删除');
      return;
    }
    feedback.alert('撤销这笔账单？', '将从账本中删除这条记录。', [
      { text: '取消', style: 'cancel' },
      {
        text: '撤销',
        style: 'destructive',
        onPress: () => {
          void deleteLedgerTransaction(transaction.id).then(async () => {
            executedLedgerIdsRef.current.delete(message.id);
            LayoutAnimation.configureNext({
              duration: 200,
              create: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
              update: { type: LayoutAnimation.Types.easeInEaseOut },
              delete: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
            });
            const nextText = message.text.replace(receipt.rawMatch, receipt.rawMatch.replace('（已执行 · ', '（已撤销 · '));
            await chat.update({ ...message, text: nextText });
            feedback.notice('已撤销这笔账单');
          }).catch((cause: unknown) => {
            feedback.alert('撤销失败', cause instanceof Error ? cause.message : '请稍后重试。');
          });
        },
      },
    ]);
  }, [chat, deleteLedgerTransaction, findLedgerTransactionForReceipt]);

  const renameConversation = (conversationId: string, currentTitle: string) => {
    feedback.prompt('重命名对话', undefined, (value) => {
      if (!value.trim()) return;
      void chat.rename(conversationId, value).catch((cause: unknown) => feedback.alert('重命名失败', aiErrorMessage(cause)));
    }, currentTitle);
  };

  const deleteConversation = (conversationId: string, title: string) => {
    feedback.alert('删除这个对话？', `“${title}”会从本机删除，无法恢复。`, [
      { text: '取消', style: 'cancel' },
      { text: '删除', style: 'destructive', onPress: () => void chat.remove(conversationId).catch((cause: unknown) => feedback.alert('删除失败', aiErrorMessage(cause))) },
    ]);
  };

  const showConversationActions = (conversationId: string, title: string) => {
    feedback.alert(title, undefined, [
      { text: '取消', style: 'cancel' },
      { text: '重命名', onPress: () => renameConversation(conversationId, title) },
      { text: '删除', style: 'destructive', onPress: () => deleteConversation(conversationId, title) },
    ]);
  };

  const clearHistory = () => {
    feedback.alert('清空全部历史对话？', '所有对话会从本机删除，无法恢复。', [
      { text: '取消', style: 'cancel' },
      { text: '清空', style: 'destructive', onPress: () => void chat.clearAll().then(() => { feedback.notice('已清空历史对话'); setHistoryOpen(false); }).catch((cause: unknown) => feedback.alert('清空失败', aiErrorMessage(cause))) },
    ]);
  };

  const undoMemories = useCallback(async () => {
    const count = await knowledge.undoAutoMemories();
    setPendingMemoryBatch(null);
    if (count > 0) feedback.notice(`已撤销 ${count} 条自动记忆`);
  }, [knowledge]);

  const personIdsForNames = useCallback((names: string[]): string[] => {
    if (!names.length) return [];
    return people.filter((person) => [personDisplayName(person), person.name, person.nickname ?? ''].some((value) => names.includes(value))).map((person) => person.id);
  }, [people]);

  const executeAppAction = useCallback(async (message: AiChatMessage, prepared: PreparedAiAction, key: string) => {
    const action = prepared.action;
    if (!action) return;
    setActionState((current) => ({ ...current, [key]: { status: 'running' } }));
    try {
      if (action.tool === 'ledger.create') {
        const now = new Date().toISOString();
        const transaction: LedgerTransaction = {
          id: `ledger_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
          type: action.type,
          amountCents: action.amountCents,
          category: action.category,
          dayKey: action.dayKey,
          note: action.note,
          createdAt: now,
          updatedAt: now,
        };
        await createLedgerTransaction(transaction);
        executedLedgerIdsRef.current.set(message.id, transaction.id);
      } else if (action.tool === 'post.create') {
        await savePost(action.body, personIdsForNames(action.personNames), action.dayKey, action.locationName);
      } else if (action.tool === 'person.create') {
        await createPerson(action.name);
      } else if (action.tool === 'memory.remember') {
        await knowledge.rememberMemory({ content: action.content, kind: 'semantic' });
      } else if (action.tool === 'checkin.today') {
        if (!todayCheckIn) await checkInToday();
      }
      const stripped = parseActionProposals(message.text).visibleText;
      const summary = prepared.fields.map((field) => `${field.label} ${field.value}`).join('，');
      await chat.update({ ...message, text: `${stripped}\n\n（已执行 · ${prepared.title}：${summary}）` });
      feedback.notice(todayCheckIn && action.tool === 'checkin.today' ? '今天已经打过卡了' : '已执行');
    } catch (cause) {
      setActionState((current) => ({ ...current, [key]: { status: 'error', error: cause instanceof Error ? cause.message : '执行失败，请稍后重试。' } }));
    }
  }, [chat, checkInToday, createLedgerTransaction, createPerson, knowledge, personIdsForNames, savePost, todayCheckIn]);

  const dismissAppAction = useCallback(async (message: AiChatMessage) => {
    const stripped = parseActionProposals(message.text).visibleText;
    await chat.update({ ...message, text: `${stripped}\n\n（已忽略这个操作）` }).catch((cause: unknown) => feedback.alert('操作失败', aiErrorMessage(cause)));
  }, [chat]);

  const groups = useMemo(() => {
    const map = new Map<string, typeof chat.conversations>();
    for (const conversation of chat.conversations) {
      const key = dayBucket(conversation.updatedAt);
      map.set(key, [...(map.get(key) ?? []), conversation]);
    }
    return [...map.entries()];
  }, [chat.conversations]);

  const lastMessage = chat.messages[chat.messages.length - 1];
  const showEmpty = !chat.messages.length && !thinking && !failure;
  const emptyTopOffset = Math.min(104, Math.max(36, Math.round(windowHeight * 0.12)));
  const recentConversations = desktop ? [] : chat.conversations.slice(0, 2);
  const citationSnippet = useMemo(() => {
    if (!citationPreview?.source) return null;
    if (citationPreview.source.snippet?.trim()) return citationPreview.source.snippet.slice(0, 260);
    const route = citationPreview.source.route;
    if (!route) return null;
    if (route.startsWith('/post/')) {
      const targetPostId = route.slice('/post/'.length);
      const targetPost = posts.find((item) => item.id === targetPostId);
      if (targetPost) return stripMarkdownPreview(targetPost.bodyMarkdown).slice(0, 260) || null;
    }
    if (route.startsWith('/person/')) {
      const targetPersonId = route.slice('/person/'.length);
      const targetPerson = people.find((item) => item.id === targetPersonId);
      if (targetPerson) return [targetPerson.relationToMe, targetPerson.impression, targetPerson.bio].filter(Boolean).join('\n') || null;
    }
    return null;
  }, [citationPreview, people, posts]);

  const showHoldToTalkComposer = canHoldToTalk && voiceMode;
  const showVoiceHoldOverlay = canHoldToTalk && voiceMode && (voiceHolding || voiceDictation.phase !== 'idle');
  const voiceOverlayHeight = Math.min(390, Math.max(280, Math.round(windowHeight * 0.42)));
  const effortChip = supportsReasoningEffort ? (
    <Pressable accessibilityLabel={`调整深度思考，当前${AI_REASONING_EFFORT_LABELS[activeEffort]}`} accessibilityRole="button" hitSlop={8} onPress={() => setEffortOpen(true)} style={({ pressed }) => [styles.effortChip, effortActive && styles.effortChipActive, pressed && styles.pressed]}>
      <SymbolView name={{ android: 'flare', ios: 'sparkle', web: 'flare' }} size={16} tintColor={effortActive ? colors.life : colors.inkFaint} type="hierarchical" />
      <Text style={[styles.effortChipLabel, effortActive && styles.effortChipLabelActive]}>深度思考</Text>
      <View style={[styles.effortChipDivider, effortActive && styles.effortChipDividerActive]} />
      <Text style={[styles.effortChipValue, effortActive && styles.effortChipValueActive]}>{AI_REASONING_EFFORT_LABELS[activeEffort]}</Text>
    </Pressable>
  ) : null;

  const handleDesktopInputKeyPress = (event: { nativeEvent: { key?: string; shiftKey?: boolean; isComposing?: boolean; keyCode?: number }; preventDefault?(): void }) => {
    if (!desktop) return;
    const native = event.nativeEvent as KeyboardEvent & { isComposing?: boolean; keyCode?: number };
    if (native.isComposing || native.keyCode === 229) return;
    if (native.key !== 'Enter' || native.shiftKey) return;
    if (thinking || voiceDictation.busy || !ai.enabled || !input.trim()) return;
    event.preventDefault?.();
    void send(input);
  };

  const chatArea = (
    <AppKeyboardAvoidingView style={styles.flex}>
      {!ai.enabled ? <View style={[styles.noticeCard, desktop && styles.desktopChatColumn]}><Text style={styles.noticeText}>AI 功能未启用，启用后可以就本机记录提问。</Text><Pressable accessibilityRole="button" onPress={() => router.push('/ai-settings' as RelativePathString)} style={styles.noticeButton}><Text style={styles.noticeButtonText}>去设置</Text></Pressable></View> : null}
      {knowledge.indexing ? <View style={[styles.indexBanner, desktop && styles.desktopChatColumn]}><ActivityIndicator color={colors.inkFaint} size="small" /><Text style={styles.indexBannerText}>正在整理本机记录…</Text></View> : null}

      <View style={styles.scrollWrap}>
        <ScrollView
          contentContainerStyle={[styles.content, desktop && styles.desktopContent]}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={(_w, contentHeight) => {
            updateScrollTracking({ contentHeight });
            if (autoFollowRef.current) scrollToEnd();
          }}
          onLayout={(event) => {
            const nextViewport = event.nativeEvent.layout.height;
            const prevViewport = scrollMetricsRef.current.viewportHeight;
            const wasAutoFollowing = autoFollowRef.current;
            if (prevViewport > 0 && nextViewport < prevViewport && wasAutoFollowing && !showEmpty) {
              scrollMetricsRef.current.viewportHeight = nextViewport;
              autoFollowRef.current = true;
              scrollToEnd();
              return;
            }
            updateScrollTracking({ viewportHeight: nextViewport });
          }}
          onScroll={(event) => updateScrollTracking({
            contentHeight: event.nativeEvent.contentSize.height,
            offsetY: event.nativeEvent.contentOffset.y,
            viewportHeight: event.nativeEvent.layoutMeasurement.height,
          })}
          ref={scrollRef}
          scrollEventThrottle={32}
        >
        {showEmpty ? <View style={[styles.empty, { paddingTop: emptyTopOffset }]}>
          <Text style={styles.emptyTitle}>问记录里的任何事</Text>
          <Text style={styles.emptyText}>回答只依据本机记录与记忆，没有相关内容时会直接说没有。</Text>
          <View style={styles.chips}>
            {SUGGESTIONS.map((suggestion) => (
              <Pressable accessibilityRole="button" disabled={!ai.enabled} key={suggestion} onPress={() => void send(suggestion)} style={({ pressed }) => [styles.chip, !ai.enabled && styles.disabled, pressed && styles.pressed]}>
                <Text style={styles.chipText}>{suggestion}</Text>
              </Pressable>
            ))}
          </View>
          {recentConversations.length ? (
            <View style={styles.recentSection}>
              {recentConversations.map((conversation, index) => (
                <Pressable
                  accessibilityRole="button"
                  key={conversation.id}
                  onPress={() => { autoFollowRef.current = true; setShowScrollToBottom(false); setFailure(null); void chat.open(conversation.id).catch(() => undefined); }}
                 style={({ pressed }) => [styles.recentRow, index === recentConversations.length - 1 && styles.recentRowLast, pressed && styles.rowPressed]}
                >
                  <SymbolView name={{ android: 'history', ios: 'clock', web: 'history' }} size={13} tintColor={colors.inkFaint} type="hierarchical" />
                  <Text numberOfLines={1} style={styles.recentTitle}>{conversation.title}</Text>
                  <Text style={styles.recentTime}>{formatRelativeTime(conversation.updatedAt)}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View> : null}

        {chat.messages.map((message) => message.role === 'user'
          ? <View key={message.id} style={styles.userRow}><View style={styles.bubble}>
              {message.reference ? <QuotedRecord reference={message.reference} /> : null}
              <Text selectable style={styles.userText}>{message.text}</Text>
            </View></View>
          : (() => {
            const parsed = parseActionProposals(message.text);
            const receiptParsed = extractExecutedReceipts(parsed.visibleText);
            const cited = citedSourceIds(receiptParsed.bodyText);
            const visibleSources = cited.size ? message.sources.filter((source) => cited.has(source.citationId)) : message.sources.slice(0, 8);
            const sourcesExpanded = Boolean(expandedSources[message.id]);
            const canRegenerate = lastMessage?.id === message.id && lastMessage.role === 'assistant' && !thinking;
            return <View key={message.id} style={styles.answerBlock}>
            {receiptParsed.bodyText.trim()
              ? <View style={styles.answerMarkdown}><MarkdownView citations={message.sources.map((source) => source.citationId)} dom={{ containerStyle: styles.answerMarkdown, matchContents: true, scrollEnabled: false, style: styles.answerMarkdown }} markdown={receiptParsed.bodyText} media={[]} onCitationPress={(citationId) => openCitationPreview(message, citationId)} theme={editorTheme()} variant="chat" /></View>
              : null}
            {receiptParsed.receipts.map((receipt, index) => (
              <ExecutedReceiptCard
                key={`${message.id}_receipt_${index}`}
                onEdit={() => editReceiptTransaction(message, receipt)}
                onUndo={() => revertReceiptTransaction(message, receipt)}
                receipt={receipt}
              />
            ))}
            {receiptParsed.dismissed ? <Text style={styles.dismissedNote}>已忽略操作</Text> : null}
            {parsed.proposals.map((proposal, index) => {
              const prepared = prepareAction(proposal, { today });
              const key = `${message.id}:${index}`;
              return <AiActionCard actionState={actionState[key]} key={key} onDismiss={() => void dismissAppAction(message)} onRun={() => void executeAppAction(message, prepared, key)} prepared={prepared} />;
            })}
            {visibleSources.length ? (
              <View style={styles.sourcesSection}>
                <Pressable accessibilityRole="button" accessibilityState={{ expanded: sourcesExpanded }} onPress={() => toggleSourcesExpanded(message.id)} style={({ pressed }) => [styles.sourcesCapsule, pressed && styles.pressed]}>
                  <SymbolView name={{ android: 'description', ios: 'doc.text', web: 'description' }} size={14} tintColor={colors.inkSoft} type="hierarchical" />
                  <Text style={styles.sourcesCapsuleText}>{cited.size ? '引用了' : '检索到'} {visibleSources.length} 条记录</Text>
                  <View style={styles.sourcesCapsuleRight}>
                    {message.inputTokens ? <Text style={styles.sourcesCapsuleTokens}>{formatTokens(message.inputTokens)} token</Text> : null}
                    <SymbolView name={{ android: sourcesExpanded ? 'expand_less' : 'expand_more', ios: sourcesExpanded ? 'chevron.up' : 'chevron.down', web: sourcesExpanded ? 'expand_less' : 'expand_more' }} size={15} tintColor={colors.inkFaint} type="hierarchical" />
                  </View>
                </Pressable>
                {sourcesExpanded ? (
                  <View style={styles.sources}>
                    {visibleSources.map((source, index) => {
                      const isPeopleOrigin = source.origin === 'people' || (!source.origin && source.route.startsWith('/person/'));
                      const content = <>
                        <View style={styles.sourceBadge}><Text style={styles.sourceBadgeText}>{source.citationId}</Text></View>
                        <View style={styles.sourceCopy}>
                          <Text numberOfLines={1} style={styles.sourceTitle}>{source.title}</Text>
                          <View style={styles.sourceMetaRow}>
                            <View style={styles.sourceOriginPill}><Text style={styles.sourceOriginText}>{isPeopleOrigin ? '人物资料' : '我的信息'}</Text></View>
                            {source.dayKey ? <Text style={styles.sourceMeta}>{source.dayKey.replaceAll('-', '.')}</Text> : null}
                            {source.personNames.length ? <Text numberOfLines={1} style={[styles.sourceMeta, styles.sourceMetaPeople]}>{source.personNames.join('、')}</Text> : null}
                          </View>
                        </View>
                        {source.route ? <SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} size={15} tintColor={colors.inkFaint} type="hierarchical" /> : null}
                      </>;
                      const key = `${message.id}_${source.route}_${index}`;
                      return source.route
                        ? <Pressable accessibilityRole="button" key={key} onPress={() => setCitationPreview({ citationId: source.citationId, source })} style={({ pressed }) => [styles.sourceRow, index === visibleSources.length - 1 && styles.sourceRowLast, pressed && styles.pressed]}>{content}</Pressable>
                        : <View key={key} style={[styles.sourceRow, index === visibleSources.length - 1 && styles.sourceRowLast]}>{content}</View>;
                    })}
                  </View>
                ) : null}
              </View>
            ) : null}
            <View style={styles.answerActions}>
              {canRegenerate ? <Pressable accessibilityLabel="重新生成回答" accessibilityRole="button" hitSlop={10} onPress={() => void regenerate(message)} style={({ pressed }) => [styles.iconAction, pressed && styles.pressed]}><SymbolView name={{ android: 'refresh', ios: 'arrow.clockwise', web: 'refresh' }} size={16} tintColor={colors.inkFaint} type="hierarchical" /></Pressable> : null}
              <Pressable accessibilityLabel="复制回答" accessibilityRole="button" hitSlop={10} onPress={() => { void Clipboard.setStringAsync(receiptParsed.bodyText); feedback.notice('已复制'); }} style={({ pressed }) => [styles.iconAction, pressed && styles.pressed]}><SymbolView name={{ android: 'content_copy', ios: 'doc.on.doc', web: 'content_copy' }} size={16} tintColor={colors.inkFaint} type="hierarchical" /></Pressable>
              {message.memoryCount > 0 ? <Pressable accessibilityRole="button" onPress={() => router.push('/ai-memory' as RelativePathString)} style={({ pressed }) => [styles.memoryAction, pressed && styles.pressed]}><Text style={styles.memoryActionText}>{message.memoryCount} 条记忆</Text></Pressable> : null}
              {!visibleSources.length && message.inputTokens ? <Text style={styles.tokenText}>带入 {formatTokens(message.inputTokens)} token</Text> : null}
            </View>
          </View>;
          })())}

        {thinking ? <ThinkingIndicator /> : null}

        {failure ? <View style={styles.failureBlock}>
          <Text style={styles.failureText}>{failure.text}</Text>
          <Pressable accessibilityRole="button" onPress={() => { setFailure(null); void send(failure.question, { saveQuestion: false }); }} style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}><SymbolView name={{ android: 'refresh', ios: 'arrow.clockwise', web: 'refresh' }} size={14} tintColor={colors.ink} type="hierarchical" /><Text style={styles.retryText}>重试</Text></Pressable>
        </View> : null}

        {pendingMemoryBatch ? <View style={styles.memoryToast}><Text style={styles.memoryToastText}>已自动记住 {pendingMemoryBatch} 件事</Text><Pressable accessibilityRole="button" onPress={() => router.push('/ai-memory' as RelativePathString)}><Text style={styles.memoryToastAction}>查看</Text></Pressable><Pressable accessibilityRole="button" onPress={() => void undoMemories()}><Text style={styles.memoryToastAction}>撤销</Text></Pressable></View> : null}
        </ScrollView>
        {!showEmpty && showScrollToBottom ? (
          <Pressable
            accessibilityLabel="回到底部"
            accessibilityRole="button"
            hitSlop={6}
            onPress={() => {
              autoFollowRef.current = true;
              setShowScrollToBottom(false);
              scrollToEnd();
            }}
           style={({ pressed }) => [styles.scrollToBottomButton, pressed && styles.pressed]}
          >
            <SymbolView name={{ android: 'keyboard_arrow_down', ios: 'chevron.down', web: 'keyboard_arrow_down' }} size={18} tintColor={colors.inkSoft} type="hierarchical" />
          </Pressable>
        ) : null}
      </View>

      <View style={[styles.composer, desktop && styles.desktopComposer, showVoiceHoldOverlay && styles.composerHidden]}>
        <View accessibilityElementsHidden={showDesktopVoiceOverlay} importantForAccessibility={showDesktopVoiceOverlay ? 'no-hide-descendants' : 'auto'} style={[styles.composerCard, voiceActive && styles.composerCardDictating, showDesktopVoiceOverlay && styles.composerUnderlayHidden]} testID="ai-chat-composer-card">
          {showHoldToTalkComposer ? (
            <>
              <HoldToTalkButton
                active={voiceHolding}
                disabled={thinking}
                label={thinking ? 'AI 正在回答…' : '按住说话'}
                onCancelArm={setVoiceCancelArmed}
                onRelease={(cancelled) => { void finishHoldToTalk(cancelled); }}
                onStart={startHoldToTalk}
              />
              <View style={styles.composerFooter}>
                {effortChip}
                <View style={styles.composerSpacer} />
                {thinking ? (
                  <Pressable accessibilityLabel="停止生成" accessibilityRole="button" hitSlop={4} onPress={stop} style={({ pressed }) => [styles.sendButton, pressed && styles.pressed]}>
                    <SymbolView name={{ android: 'stop', ios: 'stop.fill', web: 'stop' }} size={15} tintColor={colors.onLife} type="hierarchical" />
                  </Pressable>
                ) : null}
                <Pressable accessibilityLabel="切换到键盘输入" accessibilityRole="button" hitSlop={8} onPress={exitVoiceMode} style={({ pressed }) => [styles.voiceKeyboardButton, pressed && styles.pressed]} testID="ai-voice-mode-keyboard">
                  <SymbolView name={{ android: 'keyboard', ios: 'keyboard', web: 'keyboard' }} size={22} tintColor={colors.inkSoft} type="hierarchical" />
                </Pressable>
              </View>
            </>
          ) : (
            <>
              <TextInput
                autoCorrect={false}
                editable={!thinking && !voiceDictation.busy}
                multiline
                onChangeText={(text) => { setInput(text); inputSelectionKnownRef.current = false; }}
                onKeyPress={desktop ? (handleDesktopInputKeyPress as never) : undefined}
                onSelectionChange={(event) => {
                  inputSelectionRef.current = event.nativeEvent.selection;
                  inputSelectionKnownRef.current = true;
                }}
                placeholder="问点什么…"
                placeholderTextColor={colors.inkFaint}
                ref={inputRef}
                selection={forcedSelection ?? undefined}
                style={styles.composerInput}
                testID="ai-chat-composer-input"
                value={input}
              />
              <View style={styles.composerFooter}>
                {effortChip}
                <View style={styles.composerSpacer} />
                {(desktop || canHoldToTalk) ? <VoiceInputButton disabled={thinking || voiceModePreparing} downloadProgress={voiceModel.phase === 'downloading' ? voiceModel.progress : undefined} onPress={() => { void enterVoiceMode(); }} size={30} testID="ai-voice-input-button" /> : null}
                <Pressable accessibilityLabel={thinking ? '停止生成' : '发送'} accessibilityRole="button" hitSlop={4} disabled={thinking ? false : (!input.trim() || !ai.enabled)} onPress={thinking ? stop : () => void send(input)} style={({ pressed }) => [styles.sendButton, !thinking && (!input.trim() || !ai.enabled) && styles.sendButtonInactive, pressed && styles.pressed]}>
                  {thinking ? <SymbolView name={{ android: 'stop', ios: 'stop.fill', web: 'stop' }} size={15} tintColor={colors.onLife} type="hierarchical" /> : <SymbolView name={{ android: 'arrow_upward', ios: 'arrow.up', web: 'arrow_upward' }} size={16} tintColor={colors.onLife} type="hierarchical" />}
                </Pressable>
              </View>
            </>
          )}
        </View>
        {showDesktopVoiceOverlay ? (
          <DesktopVoiceOverlay
            canSend={ai.enabled && voiceDictation.phase === 'listening' && voiceDictation.text.trim().length > 0}
            canStop={voiceDictation.phase === 'listening'}
            onCancel={voiceDictation.cancel}
            onSend={() => { void sendDesktopVoice(); }}
            onStop={() => { void voiceDictation.stop(); }}
            text={voiceDictation.text}
            visible={showDesktopVoiceOverlay}
            waveform={voiceDictation.waveform}
          />
        ) : null}
      </View>
    </AppKeyboardAvoidingView>
  );

  return <View style={styles.safeArea}>
    <SafeAreaView style={styles.flex}>
    <ToolPageHeader
      leading={desktop && historyCollapsed ? (
        <ToolPageHeaderAction accessibilityLabel="显示历史对话" onPress={() => setHistoryCollapsed(false)}>
          <SymbolView name={{ android: 'view_sidebar', ios: 'sidebar.left', web: 'view_sidebar' }} size={20} tintColor={colors.inkSoft} type="hierarchical" />
        </ToolPageHeaderAction>
      ) : undefined}
      onBack={() => router.back()}
      right={desktop ? (historyCollapsed ? (
        <View style={styles.headerActions}>
          <ToolPageHeaderAction accessibilityLabel="新对话" onPress={startNewConversation}>
            <SymbolView name={{ android: 'add', ios: 'plus', web: 'add' }} size={19} tintColor={colors.life} type="hierarchical" />
          </ToolPageHeaderAction>
        </View>
      ) : undefined) : <View style={styles.headerActions}>
        <ToolPageHeaderAction accessibilityLabel="历史对话" onPress={() => setHistoryOpen(true)}><SymbolView name={{ android: 'history', ios: 'clock', web: 'history' }} size={20} tintColor={colors.inkSoft} type="hierarchical" /></ToolPageHeaderAction>
        <ToolPageHeaderAction accessibilityLabel="新对话" onPress={startNewConversation}><SymbolView name={{ android: 'add', ios: 'plus', web: 'add' }} size={20} tintColor={colors.inkSoft} type="hierarchical" /></ToolPageHeaderAction>
      </View>}
      title={chat.activeConversation?.title ?? '对话'}
    />
    {desktop ? (
      <DesktopSplitPane
        defaultWidth={DESKTOP_SECONDARY_RAIL_WIDTH}
        maxWidth={420}
        minMainWidth={380}
        minWidth={188}
        sidebar={(
          <DesktopAiHistorySidebar
            activeConversationId={chat.activeConversation?.id ?? null}
            conversations={chat.conversations}
            groups={groups}
            onActions={showConversationActions}
            onClear={clearHistory}
            onCollapse={() => setHistoryCollapsed(true)}
            onContextMenu={(conversationId, title, x, y) => setHistoryMenu({ conversationId, title, x, y })}
            onNew={startNewConversation}
            onSelect={(conversationId) => {
              autoFollowRef.current = true;
              setShowScrollToBottom(false);
              setFailure(null);
              void chat.open(conversationId).catch(() => undefined);
            }}
          />
        )}
        sidebarHidden={historyCollapsed}
        storageKey="ai-history"
      >
        {chatArea}
      </DesktopSplitPane>
    ) : chatArea}
    {historyMenu ? (
      <DesktopContextMenu
        items={[
          {
            id: 'open',
            label: '打开对话',
            onPress: () => {
              autoFollowRef.current = true;
              setShowScrollToBottom(false);
              setFailure(null);
              void chat.open(historyMenu.conversationId).catch(() => undefined);
            },
          },
          {
            id: 'delete',
            label: '删除对话',
            destructive: true,
            separatorBefore: true,
            onPress: () => deleteConversation(historyMenu.conversationId, historyMenu.title),
          },
        ]}
        onClose={() => setHistoryMenu(null)}
        x={historyMenu.x}
        y={historyMenu.y}
      />
    ) : null}

    <DraggableBottomSheet accessibilityLabel="推理强度" onClose={() => setEffortOpen(false)} open={effortOpen} sheetStyle={styles.sheet}>
      <Text style={styles.sheetTitle}>深度思考</Text>
      <Text style={styles.effortLead}>越高越深入，耗时和用量也越高。只影响当前对话；新对话回到服务商默认（{AI_REASONING_EFFORT_LABELS[defaultEffort]}）。</Text>
      <ScrollView bounces={false} nestedScrollEnabled showsVerticalScrollIndicator={false} style={styles.sheetList}>
        {AI_REASONING_EFFORTS.map((level) => {
          const selected = activeEffort === level;
          return <Pressable accessibilityRole="radio" accessibilityState={{ selected }} key={level} onPress={() => { setEffortOverride(level === defaultEffort ? null : level); setEffortOpen(false); }} style={({ pressed }) => [styles.effortRow, pressed && styles.pressed]}>
            <View style={styles.effortRowCopy}>
              <View style={styles.effortRowTitle}>
                <Text style={styles.effortRowLabel}>{AI_REASONING_EFFORT_LABELS[level]}</Text>
                {level === defaultEffort ? <Text style={styles.effortDefaultBadge}>默认</Text> : null}
              </View>
              <Text style={styles.effortRowHint}>{AI_REASONING_EFFORT_HINTS[level]}</Text>
            </View>
            {selected ? <SymbolView name={{ android: 'check', ios: 'checkmark', web: 'check' }} size={16} tintColor={colors.life} type="hierarchical" /> : null}
          </Pressable>;
        })}
      </ScrollView>
    </DraggableBottomSheet>

    <DraggableBottomSheet accessibilityLabel="引用记录预览" onClose={() => setCitationPreview(null)} open={Boolean(citationPreview)} sheetStyle={styles.citationSheet}>
      {citationPreview ? (
        <View style={styles.citationPreviewBody}>
          <View style={styles.citationPreviewHead}>
            <View style={styles.sourceBadge}><Text style={styles.sourceBadgeText}>{citationPreview.citationId}</Text></View>
            <Text style={styles.citationPreviewOrigin}>{citationPreview.source ? (citationPreview.source.origin === 'people' || (!citationPreview.source.origin && citationPreview.source.route.startsWith('/person/')) ? '人物资料' : '我的信息') : '记忆引用'}</Text>
            {citationPreview.source?.dayKey ? <Text style={styles.citationPreviewDate}>{citationPreview.source.dayKey.replaceAll('-', '.')}</Text> : null}
          </View>
          <Text style={styles.citationPreviewTitle}>{citationPreview.source?.title ?? `引用 ${citationPreview.citationId}`}</Text>
          {citationPreview.source?.personNames.length ? <Text style={styles.citationPreviewPeople}>人物：{citationPreview.source.personNames.join('、')}</Text> : null}
          {citationSnippet ? (
            <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={false} style={[styles.citationSnippetScroll, { maxHeight: Math.min(240, Math.max(140, Math.round(windowHeight * 0.28))) }]}>
              <Text style={styles.citationSnippetText}>{citationSnippet}</Text>
            </ScrollView>
          ) : null}
          {citationPreview.source?.route ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                const target = citationPreview.source;
                setCitationPreview(null);
                if (target) openSource(target);
              }}
             style={({ pressed }) => [styles.citationJumpButton, pressed && styles.pressed]}
            >
              <Text style={styles.citationJumpText}>定位并查看原文</Text>
              <SymbolView name={{ android: 'arrow_forward', ios: 'arrow.right', web: 'arrow_forward' }} size={15} tintColor={colors.onLife} type="hierarchical" />
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </DraggableBottomSheet>

    {desktop ? null : <DraggableBottomSheet accessibilityLabel="历史对话" onClose={() => setHistoryOpen(false)} open={historyOpen} sheetStyle={styles.sheet}>
      <Text style={styles.sheetTitle}>历史对话</Text>
      <ScrollView nestedScrollEnabled style={styles.sheetList} showsVerticalScrollIndicator={false}>
        {groups.map(([label, items]) => <View key={label}>
          <Text style={styles.sheetSection}>{label}</Text>
          {items.map((conversation, index) => <View key={conversation.id} style={[styles.historyRow, index === items.length - 1 && styles.historyRowLast]}>
            <Pressable
              accessibilityRole="button"
              onLongPress={() => showConversationActions(conversation.id, conversation.title)}
              onPress={() => { autoFollowRef.current = true; setShowScrollToBottom(false); setHistoryOpen(false); setFailure(null); void chat.open(conversation.id).catch(() => undefined); }}
             style={({ pressed }) => [styles.historyRowMain, pressed && styles.rowPressed]}
            >
              <Text numberOfLines={1} style={styles.historyTitle}>{conversation.title}</Text>
              <Text style={styles.historyTime}>{formatRelativeTime(conversation.updatedAt)}</Text>
            </Pressable>
            <Pressable accessibilityLabel="对话操作" accessibilityRole="button" hitSlop={12} onPress={() => showConversationActions(conversation.id, conversation.title)} style={styles.historyMore}><SymbolView name={{ android: 'more_horiz', ios: 'ellipsis', web: 'more_horiz' }} size={18} tintColor={colors.inkFaint} type="hierarchical" /></Pressable>
          </View>)}
        </View>)}
        {!chat.conversations.length ? <Text style={styles.sheetEmpty}>还没有历史对话</Text> : null}
      </ScrollView>
      <View style={styles.sheetFoot}>
        <Text style={styles.sheetNote}>对话只保存在本机，不会随备份导出。对话变长后较早的内容会自动压缩成摘要，用量里记为「对话压缩」。</Text>
        {chat.conversations.length ? <Pressable accessibilityRole="button" onPress={clearHistory} style={({ pressed }) => [styles.sheetDangerRow, pressed && styles.pressed]}><Text style={styles.sheetDanger}>清空历史对话</Text></Pressable> : null}
      </View>
    </DraggableBottomSheet>}
    </SafeAreaView>
    {showVoiceHoldOverlay ? (
      <VoiceHoldOverlay
        cancelArmed={voiceCancelArmed}
        finishing={voiceDictation.phase === 'finishing'}
        height={voiceOverlayHeight}
        paddingBottom={Math.max(insets.bottom + 20, 34)}
        text={voiceDictation.text}
        waveform={voiceDictation.waveform}
      />
    ) : null}
  </View>;
}

function DesktopAiHistorySidebar({
  activeConversationId,
  conversations,
  groups,
  onActions,
  onClear,
  onCollapse,
  onContextMenu,
  onNew,
  onSelect
}: {
  activeConversationId: string | null;
  conversations: AiConversation[];
  groups: Array<[string, AiConversation[]]>;
  onActions(conversationId: string, title: string): void;
  onClear(): void;
  onCollapse(): void;
  onContextMenu(conversationId: string, title: string, x: number, y: number): void;
  onNew(): void;
  onSelect(conversationId: string): void;
}) {
  return (
    <View testID="desktop-ai-history" style={styles.desktopHistorySidebar}>
      <View style={styles.desktopHistoryHeader}>
        <Text style={styles.desktopHistoryTitle}>历史对话</Text>
        <View style={styles.desktopHistoryHeaderActions}>
          <ToolPageHeaderAction accessibilityLabel="新对话" onPress={onNew}>
            <SymbolView name={{ android: 'add', ios: 'plus', web: 'add' }} size={18} tintColor={colors.life} type="hierarchical" />
          </ToolPageHeaderAction>
          <ToolPageHeaderAction accessibilityLabel="收起历史对话" onPress={onCollapse}>
            <SymbolView name={{ android: 'view_sidebar', ios: 'sidebar.left', web: 'view_sidebar' }} size={18} tintColor={colors.inkSoft} type="hierarchical" />
          </ToolPageHeaderAction>
        </View>
      </View>
      <ScrollView style={styles.desktopHistoryScroll} showsVerticalScrollIndicator={false}>
        {groups.map(([label, items]) => (
          <View key={label}>
            <Text style={styles.desktopHistorySection}>{label}</Text>
            {items.map((conversation) => (
              <View
                key={conversation.id}
                style={[styles.desktopHistoryRow, activeConversationId === conversation.id && styles.desktopHistoryRowActive]}
                {...({
                  onContextMenu: (event: { preventDefault(): void; clientX: number; clientY: number }) => {
                    event.preventDefault();
                    onContextMenu(conversation.id, conversation.title, event.clientX, event.clientY);
                  },
                } as object)}
              >
                <Pressable accessibilityRole="button" onPress={() => onSelect(conversation.id)} style={({ pressed }) => [styles.desktopHistoryMain, pressed && styles.rowPressed]}>
                  <Text numberOfLines={1} style={[styles.desktopHistoryConversationTitle, activeConversationId === conversation.id && styles.desktopHistoryConversationTitleActive]}>{conversation.title}</Text>
                  <Text style={styles.desktopHistoryTime}>{formatRelativeTime(conversation.updatedAt)}</Text>
                </Pressable>
                <Pressable accessibilityLabel="对话操作" accessibilityRole="button" hitSlop={8} onPress={() => onActions(conversation.id, conversation.title)} style={styles.desktopHistoryMore}>
                  <SymbolView name={{ android: 'more_horiz', ios: 'ellipsis', web: 'more_horiz' }} size={16} tintColor={colors.inkFaint} type="hierarchical" />
                </Pressable>
              </View>
            ))}
          </View>
        ))}
        {!conversations.length ? <Text style={styles.desktopHistoryEmpty}>还没有历史对话</Text> : null}
      </ScrollView>
      {conversations.length ? <Pressable accessibilityRole="button" onPress={onClear} style={({ pressed }) => [styles.desktopHistoryClear, pressed && styles.rowPressed]}><Text style={styles.desktopHistoryClearText}>清空历史对话</Text></Pressable> : null}
    </View>
  );
}

/** 用户消息里展示这次提问引用的那条记录，点开回到记录详情。 */
function QuotedRecord({ reference }: { reference: AiChatMessageReference }) {
  const router = useRouter();
  return (
    <Pressable
      accessibilityLabel={reference.dayKey ? `查看引用的记录，${reference.dayKey}` : '查看引用的记录'}
      accessibilityRole="button"
      onPress={() => router.push(`/post/${reference.id}` as RelativePathString)}
     style={({ pressed }) => [styles.quotedRecord, pressed && styles.pressed]}
    >
      <View style={styles.quotedRecordHead}>
        <SymbolView name={{ android: 'format_quote', ios: 'text.quote', web: 'format_quote' }} size={12} tintColor={colors.lifeDeep} type="hierarchical" />
        <Text style={styles.quotedRecordDate}>{reference.dayKey ? reference.dayKey.replaceAll('-', '.') : '记录'}</Text>
      </View>
      {reference.title ? <Text numberOfLines={2} style={styles.quotedRecordText}>{reference.title}</Text> : null}
    </Pressable>
  );
}

function ThinkingIndicator() {
  const pulse = useRef(new Animated.Value(0.35)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 700, useNativeDriver: Platform.OS !== 'web' }),
        Animated.timing(pulse, { toValue: 0.35, duration: 700, useNativeDriver: Platform.OS !== 'web' }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  return (
    <View style={styles.thinkingPill}>
      <Animated.View style={[styles.thinkingDot, { opacity: pulse }]} />
      <Text style={styles.thinkingText}>思考中…</Text>
    </View>
  );
}

function ReceiptDivider() {
  return (
    <View style={styles.receiptDividerRow}>
      <View style={styles.receiptNotchSlot}>
        <View style={[styles.receiptNotchCircle, styles.receiptNotchLeft]} />
      </View>
      <View style={styles.receiptDashWrap}>
        <View style={styles.receiptDashClip}>
          <View style={styles.receiptDashLine} />
        </View>
      </View>
      <View style={styles.receiptNotchSlot}>
        <View style={[styles.receiptNotchCircle, styles.receiptNotchRight]} />
      </View>
    </View>
  );
}

function ExecutedReceiptCard({ onEdit, onUndo, receipt }: {
  onEdit(): void;
  onUndo(): void;
  receipt: ExecutedReceipt;
}) {
  const isLedger = receipt.title.includes('账');
  const reverted = receipt.status === 'reverted';
  if (isLedger) {
    const typeLabel = receipt.fields['类型'] || '支出';
    const isExpense = typeLabel !== '收入';
    const amount = receipt.fields['金额'] || '¥0.00';
    const category = receipt.fields['分类'] || '其他';
    const dayKey = (receipt.fields['日期'] || '').replaceAll('-', '.');
    const note = receipt.fields['备注'];
    return (
      <View style={styles.receiptCard}>
        <View style={[styles.receiptUpper, reverted && styles.receiptUpperReverted]}>
          <View style={[styles.receiptIconBox, reverted && styles.receiptIconBoxReverted]}>
            <SymbolView name={ledgerCategoryIcon(category)} size={17} tintColor={reverted ? colors.inkFaint : colors.life} type="hierarchical" />
          </View>
          <View style={styles.receiptCopy}>
            <View style={styles.receiptPrimaryRow}>
              <Text numberOfLines={1} style={styles.receiptPrimary}>{category}</Text>
              {note ? <Text numberOfLines={1} style={styles.receiptNote}>{note}</Text> : null}
            </View>
            <View style={styles.receiptMetaRow}>
              <View style={styles.receiptTypeBadge}><Text style={styles.receiptTypeText}>{typeLabel}</Text></View>
              {dayKey ? <Text numberOfLines={1} style={styles.receiptSecondary}>{dayKey}</Text> : null}
            </View>
          </View>
          <Text style={[styles.receiptAmount, isExpense ? styles.receiptAmountExpense : styles.receiptAmountIncome, reverted && styles.receiptAmountReverted]}>
            {isExpense ? `-${amount}` : `+${amount}`}
          </Text>
        </View>
        <ReceiptDivider />
        <View style={styles.receiptFooter}>
          <Text style={reverted ? styles.receiptStatusReverted : styles.receiptStatusDone}>
            {reverted ? '已撤销' : '✓ 已写入账本'}
          </Text>
          {!reverted ? (
            <View style={styles.receiptFooterActions}>
              <Pressable accessibilityRole="button" hitSlop={8} onPress={onEdit} style={({ pressed }) => [pressed && styles.rowPressed]}>
                <Text style={styles.receiptEditText}>修改</Text>
              </Pressable>
              <Pressable accessibilityRole="button" hitSlop={8} onPress={onUndo} style={({ pressed }) => [pressed && styles.rowPressed]}>
                <Text style={styles.receiptUndoText}>撤销</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      </View>
    );
  }

  const summaryPairs = Object.entries(receipt.fields);
  return (
    <View style={styles.receiptCard}>
      <View style={styles.receiptUpper}>
        <View style={styles.receiptIconBox}>
          <SymbolView name={receiptToolIcon(receipt.title)} size={17} tintColor={colors.life} type="hierarchical" />
        </View>
        <View style={styles.receiptCopy}>
          <Text numberOfLines={1} style={styles.receiptPrimary}>{receipt.title}</Text>
          {summaryPairs.length ? (
            <View style={styles.receiptDetailWrap}>
              {summaryPairs.map(([label, value]) => (
                <Text key={`${label}_${value}`} numberOfLines={1} style={styles.receiptDetailItem}>
                  <Text style={styles.receiptDetailLabel}>{label} </Text>
                  {value}
                </Text>
              ))}
            </View>
          ) : null}
        </View>
      </View>
      <ReceiptDivider />
      <View style={styles.receiptFooter}>
        <Text style={styles.receiptStatusDone}>✓ 已完成</Text>
      </View>
    </View>
  );
}

function AiActionCard({ actionState, onDismiss, onRun, prepared }: {
  actionState?: { status: 'running' | 'error'; error?: string };
  onDismiss(): void;
  onRun(): void;
  prepared: PreparedAiAction;
}) {
  const running = actionState?.status === 'running';
  return <View style={styles.actionCard}>
    <View style={styles.actionEyebrowRow}>
      <Text style={styles.actionEyebrow}>可执行操作</Text>
      <View style={styles.actionTargetBadge}><Text style={styles.actionTargetText}>写入{prepared.target}</Text></View>
    </View>
    <Text style={styles.actionTitle}>{prepared.title}</Text>
    {prepared.fields.map((field) => <View key={`${field.label}_${field.value}`} style={styles.actionField}><Text style={styles.actionFieldLabel}>{field.label}</Text><Text style={styles.actionFieldValue}>{field.value}</Text></View>)}
    {prepared.error ? <Text style={styles.actionError}>{prepared.error}</Text> : null}
    {actionState?.status === 'error' ? <Text style={styles.actionError}>{actionState.error}</Text> : null}
    <View style={styles.actionButtons}>
      {prepared.action ? <Pressable accessibilityRole="button" disabled={running} onPress={onRun} style={({ pressed }) => [styles.actionPrimary, running && styles.disabled, pressed && styles.pressed]}>{running ? <ActivityIndicator color={colors.onLife} size="small" /> : <Text style={styles.actionPrimaryText}>执行</Text>}</Pressable> : null}
      <Pressable accessibilityRole="button" disabled={running} onPress={onDismiss} style={({ pressed }) => [styles.actionGhost, running && styles.disabled, pressed && styles.pressed]}><Text style={styles.actionGhostText}>{prepared.action ? '忽略' : '知道了'}</Text></Pressable>
    </View>
  </View>;
}

function HoldToTalkButton({ active, disabled, label, onCancelArm, onRelease, onStart }: {
  active: boolean;
  disabled: boolean;
  label: string;
  onCancelArm(armed: boolean): void;
  onRelease(cancelled: boolean): void;
  onStart(): void;
}) {
  const latestRef = useRef({ active, disabled, onCancelArm, onRelease, onStart });
  latestRef.current = { active, disabled, onCancelArm, onRelease, onStart };
  const cancelArmedRef = useRef(false);
  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => !latestRef.current.disabled,
    onMoveShouldSetPanResponder: () => !latestRef.current.disabled,
    onPanResponderGrant: () => {
      cancelArmedRef.current = false;
      latestRef.current.onCancelArm(false);
      latestRef.current.onStart();
    },
    onPanResponderMove: (_event, gesture) => {
      const armed = gesture.dy <= -HOLD_TO_TALK_CANCEL_DISTANCE;
      if (armed === cancelArmedRef.current) return;
      cancelArmedRef.current = armed;
      latestRef.current.onCancelArm(armed);
    },
    onPanResponderRelease: (_event, gesture) => {
      cancelArmedRef.current = false;
      latestRef.current.onCancelArm(false);
      latestRef.current.onRelease(gesture.dy <= -HOLD_TO_TALK_CANCEL_DISTANCE);
    },
    onPanResponderTerminate: () => {
      cancelArmedRef.current = false;
      latestRef.current.onCancelArm(false);
      latestRef.current.onRelease(true);
    },
    onPanResponderTerminationRequest: () => false,
    onShouldBlockNativeResponder: () => true,
  }), []);
  return (
    <View
      accessibilityHint="按住说话，松手转文字；向上滑动可取消"
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      accessible
      collapsable={false}
      onAccessibilityTap={() => {
        const latest = latestRef.current;
        if (latest.disabled) return;
        if (latest.active) latest.onRelease(false);
        else latest.onStart();
      }}
      style={[styles.holdToTalkButton, active && styles.holdToTalkButtonActive, disabled && styles.holdToTalkButtonDisabled]}
      testID="ai-hold-to-talk-button"
      {...responder.panHandlers}
    >
      <Text style={[styles.holdToTalkButtonText, disabled && styles.holdToTalkButtonTextDisabled]}>{label}</Text>
    </View>
  );
}

function VoiceHoldOverlay({ cancelArmed, finishing, height, paddingBottom, text, waveform }: { cancelArmed: boolean; finishing: boolean; height: number; paddingBottom: number; text: string; waveform: number[] }) {
  const bars = fillVoiceWaveform(waveform, HOLD_TO_TALK_WAVE_BARS).map((level) => 6 + Math.round(level * 32));
  return (
    <View pointerEvents="none" style={[styles.voiceHoldOverlay, { height }]}>
      <Svg height="100%" style={StyleSheet.absoluteFill} width="100%">
        <Defs>
          <LinearGradient id="voiceHoldGradient" x1="0" x2="0" y1="0" y2="1">
            <Stop offset="0" stopColor={colors.paper} stopOpacity="0" />
            <Stop offset="0.32" stopColor={colors.lifeLight} stopOpacity="0.88" />
            <Stop offset="0.76" stopColor={colors.life} stopOpacity="0.98" />
            <Stop offset="1" stopColor={colors.lifeDeep} stopOpacity="1" />
          </LinearGradient>
        </Defs>
        <Rect fill="url(#voiceHoldGradient)" height="100%" width="100%" x="0" y="0" />
      </Svg>
      <View style={[styles.voiceHoldContent, { paddingBottom }]}>
        {text ? <Text numberOfLines={2} style={styles.voiceHoldTranscript}>{text}</Text> : null}
        <Text style={[styles.voiceHoldHint, cancelArmed && styles.voiceHoldHintCancel]}>{cancelArmed ? '松开取消' : finishing ? '正在转成文字…' : '松手转文字，上滑取消'}</Text>
        <View style={styles.voiceHoldWave}>
          {bars.map((barHeight, index) => (
            <View key={index} style={[styles.voiceHoldWaveBar, { height: barHeight }]} />
          ))}
        </View>
      </View>
    </View>
  );
}

function VoiceOverlayControl({ accessibilityLabel, disabled = false, icon, onPress, size = 30, testID, tone = 'ghost' }: {
  accessibilityLabel: string;
  disabled?: boolean;
  icon: ComponentProps<typeof SymbolView>['name'];
  onPress(): void;
  size?: number;
  testID?: string;
  tone?: 'ghost' | 'primary';
}) {
  const [hovered, setHovered] = useState(false);
  const primary = tone === 'primary';
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={6}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        styles.desktopVoiceControl,
        { width: size, height: size, borderRadius: size / 2 },
        primary && styles.desktopVoiceControlPrimary,
        hovered && !disabled && (primary ? styles.desktopVoiceControlPrimaryHover : styles.desktopVoiceControlHover),
        disabled && styles.desktopVoiceControlDisabled,
        pressed && styles.pressed,
      ]}
    >
      <SymbolView name={icon} size={primary ? 16 : 15} tintColor={primary ? colors.codeBackground : colors.codeForeground} type="hierarchical" />
    </Pressable>
  );
}

function DesktopVoiceOverlay({ canSend, canStop, onCancel, onSend, onStop, text, visible, waveform }: {
  canSend: boolean;
  canStop: boolean;
  onCancel(): void;
  onSend(): void;
  onStop(): void;
  text: string;
  visible: boolean;
  waveform: number[];
}) {
  const [barCount, setBarCount] = useState(DESKTOP_VOICE_WAVE_BARS);
  if (!visible) return null;
  const hasText = text.trim().length > 0;
  const bars = fillVoiceWaveform(waveform, barCount).map((level) => 5 + Math.round(level * 16));
  return (
    <View accessibilityLabel="语音输入" accessibilityViewIsModal style={styles.desktopVoiceRoot} testID="desktop-voice-overlay">
      <View style={styles.desktopVoiceInput}>
        {hasText ? (
          <Text accessibilityLiveRegion="polite" numberOfLines={1} style={styles.desktopVoiceTranscript} testID="desktop-voice-transcript">{text}</Text>
        ) : (
          <Text accessibilityLiveRegion="polite" numberOfLines={1} style={styles.desktopVoicePlaceholder}>正在听你说话…</Text>
        )}
      </View>
      <View style={styles.desktopVoiceDock}>
        <VoiceOverlayControl accessibilityLabel="取消语音输入" icon={{ android: 'close', ios: 'xmark', web: 'close' }} onPress={onCancel} size={30} testID="desktop-voice-cancel" />
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          onLayout={(event) => {
            const width = event.nativeEvent.layout.width;
            const next = Math.max(12, Math.min(DESKTOP_VOICE_WAVE_BARS, Math.floor((width + 3) / 5)));
            setBarCount((current) => (current === next ? current : next));
          }}
          style={styles.desktopVoiceWave}
        >
          {bars.map((barHeight, index) => (
            <View key={index} style={[styles.desktopVoiceWaveBar, { height: barHeight }]} />
          ))}
        </View>
        <VoiceOverlayControl accessibilityLabel="结束听写" disabled={!canStop} icon={{ android: 'stop', ios: 'stop.fill', web: 'stop' }} onPress={onStop} size={28} testID="desktop-voice-stop" />
        <VoiceOverlayControl accessibilityLabel="发送语音内容" disabled={!canSend} icon={{ android: 'arrow_upward', ios: 'arrow.up', web: 'arrow_upward' }} onPress={onSend} size={30} testID="desktop-voice-send" tone="primary" />
      </View>
    </View>
  );
}

const styles = createThemedStyles(() => ({
  safeArea: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  scrollWrap: { flex: 1, position: 'relative' },
  scrollToBottomButton: { position: 'absolute', right: 20, bottom: 14, width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.sheet, alignItems: 'center', justifyContent: 'center', ...floatingShadow() },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xl },
  desktopContent: { width: '100%', maxWidth: 800, alignSelf: 'center', paddingHorizontal: 28, paddingTop: 12, paddingBottom: spacing.xl },
  desktopChatColumn: { width: '100%', maxWidth: 760, alignSelf: 'center' },
  noticeCard: { marginHorizontal: spacing.lg, marginTop: spacing.sm, padding: spacing.md, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet },
  noticeText: { color: colors.inkSoft, fontSize: typography.size.body, lineHeight: 20 },
  noticeButton: { marginTop: spacing.sm, alignSelf: 'flex-start', minHeight: 32, justifyContent: 'center' },
  noticeButtonText: { color: colors.life, fontSize: typography.size.body, fontWeight: '600' },
  indexBanner: { marginHorizontal: spacing.lg, minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  indexBannerText: { color: colors.inkFaint, fontSize: typography.size.caption },
  empty: { paddingBottom: spacing.lg },
  emptyTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 26, fontWeight: '600', letterSpacing: 0.5 },
  emptyText: { marginTop: 8, color: colors.inkSoft, fontSize: 13.5, lineHeight: 22 },
  chips: { marginTop: 22, flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  chip: { width: '48.2%', minHeight: 48, paddingVertical: 12, paddingHorizontal: 14, justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet },
  chipText: { color: colors.ink, fontSize: 13.5, lineHeight: 19 },
  recentSection: { marginTop: 28, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet, overflow: 'hidden' },
  recentRow: { minHeight: 42, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  recentRowLast: { borderBottomWidth: 0 },
  recentTitle: { flex: 1, color: colors.inkSoft, fontSize: 13 },
  recentTime: { color: colors.inkFaint, fontSize: 11, ...TABULAR_NUMS },
  userRow: { marginTop: spacing.lg, alignItems: 'flex-end' },
  bubble: { maxWidth: '78%', paddingHorizontal: 14, paddingVertical: 10, borderTopLeftRadius: 16, borderTopRightRadius: 16, borderBottomRightRadius: 4, borderBottomLeftRadius: 16, backgroundColor: colors.lifeLight },
  quotedRecord: { marginBottom: 8, paddingHorizontal: 10, paddingVertical: 8, borderLeftWidth: 2, borderLeftColor: colors.life, borderRadius: 10, backgroundColor: colors.sheet },
  quotedRecordHead: { marginBottom: 2, flexDirection: 'row', alignItems: 'center', gap: 4 },
  quotedRecordDate: { color: colors.inkSoft, fontFamily: typography.body, fontSize: 11, ...TABULAR_NUMS },
  quotedRecordText: { color: colors.inkSoft, fontSize: 13, lineHeight: 19 },
  userText: { color: colors.ink, fontSize: 15, lineHeight: 23 },
  answerBlock: { marginTop: spacing.lg },
  answerMarkdown: { width: '100%', alignSelf: 'stretch', backgroundColor: 'transparent' },
  dismissedNote: { marginTop: 8, color: colors.inkFaint, fontSize: 12 },
  receiptCard: { width: '100%', marginTop: 12 },
  receiptUpper: { paddingVertical: 12, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 12, borderTopWidth: 1, borderLeftWidth: 1, borderRightWidth: 1, borderColor: colors.line, borderTopLeftRadius: 12, borderTopRightRadius: 12, backgroundColor: colors.sheet },
  receiptUpperReverted: { opacity: 0.56 },
  receiptIconBox: { width: 32, height: 32, borderRadius: 8, backgroundColor: colors.lifeLight, alignItems: 'center', justifyContent: 'center' },
  receiptIconBoxReverted: { backgroundColor: colors.sheetSubtle },
  receiptCopy: { flex: 1, minWidth: 0 },
  receiptPrimaryRow: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  receiptPrimary: { color: colors.ink, fontSize: 14, fontWeight: '500' },
  receiptNote: { flexShrink: 1, color: colors.inkSoft, fontSize: 12.5 },
  receiptMetaRow: { marginTop: 3, flexDirection: 'row', alignItems: 'center', gap: 6 },
  receiptTypeBadge: { paddingHorizontal: 5, paddingVertical: 1, borderRadius: 4, backgroundColor: colors.sheetSubtle },
  receiptTypeText: { color: colors.inkSoft, fontSize: 11, fontWeight: '500' },
  receiptSecondary: { color: colors.inkFaint, fontSize: 12, ...TABULAR_NUMS },
  receiptDetailWrap: { marginTop: 3, flexDirection: 'row', flexWrap: 'wrap', columnGap: 10, rowGap: 2 },
  receiptDetailItem: { color: colors.inkSoft, fontSize: 12, ...TABULAR_NUMS },
  receiptDetailLabel: { color: colors.inkFaint },
  receiptAmount: { fontFamily: typography.display, fontSize: 17, fontWeight: '600', ...TABULAR_NUMS },
  receiptAmountExpense: { color: colors.danger },
  receiptAmountIncome: { color: colors.life },
  receiptAmountReverted: { color: colors.inkFaint, textDecorationLine: 'line-through' },
  receiptDividerRow: { height: 14, flexDirection: 'row', alignItems: 'center' },
  receiptNotchSlot: { width: 7, height: 14, overflow: 'hidden', backgroundColor: colors.sheet },
  receiptNotchCircle: { position: 'absolute', top: 0, width: 14, height: 14, borderRadius: 7, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.paper },
  receiptNotchLeft: { left: -7 },
  receiptNotchRight: { right: -7 },
  receiptDashWrap: { flex: 1, height: 14, paddingHorizontal: 6, justifyContent: 'center', backgroundColor: colors.sheet },
  receiptDashClip: { height: 1, overflow: 'hidden' },
  receiptDashLine: { height: 2, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.line, borderRadius: 1 },
  receiptFooter: { height: 36, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderLeftWidth: 1, borderRightWidth: 1, borderColor: colors.line, borderBottomLeftRadius: 12, borderBottomRightRadius: 12, backgroundColor: colors.sheet },
  receiptStatusDone: { color: colors.life, fontSize: 12, fontWeight: '600' },
  receiptStatusReverted: { color: colors.inkFaint, fontSize: 12 },
  receiptFooterActions: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  receiptEditText: { color: colors.inkSoft, fontSize: 12, fontWeight: '500' },
  receiptUndoText: { color: colors.danger, fontSize: 12, fontWeight: '500' },
  sourcesSection: { marginTop: 12 },
  sourcesCapsule: { height: 36, paddingHorizontal: 12, borderRadius: 10, backgroundColor: colors.sheetSubtle, flexDirection: 'row', alignItems: 'center', gap: 8 },
  sourcesCapsuleText: { flex: 1, color: colors.inkSoft, fontSize: 12, fontWeight: '500', ...TABULAR_NUMS },
  sourcesCapsuleRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sourcesCapsuleTokens: { color: colors.inkFaint, fontSize: 11, ...TABULAR_NUMS },
  sources: { marginTop: 8, paddingHorizontal: 12, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet, overflow: 'hidden' },
  sourceRow: { minHeight: 46, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  sourceRowLast: { borderBottomWidth: 0 },
  sourceBadge: { minWidth: 26, height: 18, paddingHorizontal: 5, alignItems: 'center', justifyContent: 'center', borderWidth: 0.5, borderColor: colors.lifeLine, borderRadius: 4, backgroundColor: colors.lifeLight },
  sourceBadgeText: { color: colors.life, fontFamily: typography.body, fontSize: 11, fontWeight: '600', ...TABULAR_NUMS },
  sourceCopy: { flex: 1, gap: 2 },
  sourceTitle: { color: colors.ink, fontSize: 13 },
  sourceMetaRow: { marginTop: 2, flexDirection: 'row', alignItems: 'center', gap: 6 },
  sourceOriginPill: { paddingHorizontal: 5, paddingVertical: 1, borderRadius: 4, backgroundColor: colors.sheetSubtle },
  sourceOriginText: { color: colors.inkSoft, fontSize: 11 },
  sourceMeta: { color: colors.inkFaint, fontSize: 11, ...TABULAR_NUMS },
  sourceMetaPeople: { flexShrink: 1 },
  actionCard: { marginTop: spacing.md, padding: spacing.md, borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 12, backgroundColor: colors.sheet },
  actionEyebrowRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  actionEyebrow: { color: colors.life, fontFamily: typography.mono, fontSize: 11, letterSpacing: 1 },
  actionTargetBadge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, backgroundColor: colors.lifeLight },
  actionTargetText: { color: colors.life, fontSize: 11, fontWeight: '600' },
  actionTitle: { marginTop: 4, color: colors.ink, fontFamily: typography.display, fontSize: 18 },
  actionField: { marginTop: spacing.sm, flexDirection: 'row', gap: spacing.md },
  actionFieldLabel: { width: 36, color: colors.inkFaint, fontSize: 11 },
  actionFieldValue: { flex: 1, color: colors.ink, fontSize: typography.size.body, ...TABULAR_NUMS },
  actionError: { marginTop: spacing.sm, color: colors.danger, fontSize: 11 },
  actionButtons: { marginTop: spacing.md, flexDirection: 'row', gap: spacing.sm },
  actionPrimary: { minHeight: 40, minWidth: 92, paddingHorizontal: spacing.md, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: colors.life },
  actionPrimaryText: { color: colors.onLife, fontSize: 12, fontWeight: '700' },
  actionGhost: { minHeight: 40, paddingHorizontal: spacing.md, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  actionGhostText: { color: colors.inkSoft, fontSize: 12, fontWeight: '600' },
  answerActions: { marginTop: 8, flexDirection: 'row', alignItems: 'center', gap: 4 },
  iconAction: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  memoryAction: { minHeight: 32, marginLeft: 8, justifyContent: 'center' },
  memoryActionText: { color: colors.inkFaint, fontSize: 11, ...TABULAR_NUMS },
  tokenText: { flex: 1, textAlign: 'right', color: colors.inkFaint, fontSize: 11, ...TABULAR_NUMS },
  thinkingPill: { alignSelf: 'flex-start', marginTop: spacing.lg, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.sheet, flexDirection: 'row', alignItems: 'center', gap: 8 },
  thinkingDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: colors.life },
  thinkingText: { color: colors.inkSoft, fontSize: typography.size.caption },
  failureBlock: { marginTop: spacing.lg, padding: spacing.md, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet },
  failureText: { color: colors.inkSoft, fontSize: typography.size.caption, lineHeight: 19 },
  retryButton: { marginTop: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', minHeight: 32 },
  retryText: { color: colors.ink, fontSize: typography.size.caption, fontWeight: '600' },
  memoryToast: { marginTop: spacing.lg, minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  memoryToastText: { flex: 1, color: colors.inkFaint, fontSize: typography.size.caption },
  memoryToastAction: { color: colors.ink, fontSize: typography.size.caption, fontWeight: '600' },
  composer: { position: 'relative', paddingHorizontal: 16, paddingTop: 6, paddingBottom: 10 },
  desktopComposer: { width: '100%', maxWidth: 800, alignSelf: 'center', paddingHorizontal: 28, paddingBottom: 16 },
  composerHidden: { opacity: 0 },
  composerUnderlayHidden: { opacity: 0 },
  composerCard: { paddingTop: 12, paddingHorizontal: 14, paddingBottom: 10, borderRadius: 20, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.sheet, ...floatingShadow() },
  composerCardDictating: { borderColor: colors.lifeLine },
  holdToTalkButton: { minHeight: 60, alignItems: 'center', justifyContent: 'center', borderRadius: 14 },
  holdToTalkButtonActive: { backgroundColor: colors.lifeLight },
  holdToTalkButtonDisabled: { opacity: 0.68 },
  holdToTalkButtonText: { color: colors.ink, fontSize: 16, fontWeight: '600', letterSpacing: 0.2 },
  holdToTalkButtonTextDisabled: { color: colors.inkSoft },
  voiceKeyboardButton: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 16 },
  voiceHoldOverlay: { position: 'absolute', bottom: 0, left: 0, right: 0, zIndex: 30, elevation: 24, overflow: 'hidden', borderTopLeftRadius: 28, borderTopRightRadius: 28 },
  voiceHoldContent: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', gap: 12, paddingHorizontal: 24, paddingTop: 24 },
  voiceHoldTranscript: { maxWidth: 320, color: colors.onLife, fontSize: 16, fontWeight: '600', lineHeight: 24, textAlign: 'center' },
  voiceHoldHint: { color: colors.onLifeMuted, fontSize: 13, lineHeight: 18 },
  voiceHoldHintCancel: { color: colors.onLife, fontWeight: '700' },
  voiceHoldWave: { height: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3 },
  voiceHoldWaveBar: { width: 3, minHeight: 4, borderRadius: 2, backgroundColor: colors.onLife, opacity: 0.78 },
  desktopVoiceRoot: { position: 'absolute', top: 6, right: 16, bottom: 10, left: 16, zIndex: 2, justifyContent: 'space-between', paddingTop: 12, paddingHorizontal: 14, paddingBottom: 10, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.1)', borderRadius: 20, backgroundColor: colors.codeBackground, overflow: 'hidden', ...floatingShadow() },
  desktopVoiceInput: { flex: 1, minHeight: 38, justifyContent: 'center' },
  desktopVoiceTranscript: { color: colors.codeForeground, fontSize: 15, lineHeight: 22 },
  desktopVoicePlaceholder: { color: colors.codeForeground, fontSize: 15, lineHeight: 22, opacity: 0.46 },
  desktopVoiceDock: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 32, marginTop: 4 },
  desktopVoiceWave: { flex: 1, height: 22, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3, overflow: 'hidden' },
  desktopVoiceWaveBar: { width: 2, minHeight: 3, borderRadius: 1, backgroundColor: colors.codeForeground, opacity: 0.5 },
  desktopVoiceControl: { alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.22)', backgroundColor: 'transparent' },
  desktopVoiceControlHover: { backgroundColor: 'rgba(255, 255, 255, 0.08)' },
  desktopVoiceControlPrimary: { borderWidth: 0, backgroundColor: colors.sun },
  desktopVoiceControlPrimaryHover: { opacity: 0.88 },
  desktopVoiceControlDisabled: { opacity: 0.3 },
  composerInput: { minHeight: 38, maxHeight: 120, paddingTop: 2, paddingBottom: 6, color: colors.ink, fontSize: 15, lineHeight: 22, textAlignVertical: 'top' },
  composerFooter: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: 4 },
  composerSpacer: { flex: 1 },
  effortChip: { height: 30, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, borderRadius: 15, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.paper },
  effortChipActive: { borderColor: colors.lifeLine, backgroundColor: colors.lifeLight },
  effortChipLabel: { color: colors.inkSoft, fontSize: 12, fontWeight: '500' },
  effortChipLabelActive: { color: colors.lifeDeep, fontWeight: '600' },
  effortChipDivider: { width: StyleSheet.hairlineWidth, height: 10, backgroundColor: colors.line },
  effortChipDividerActive: { backgroundColor: colors.lifeLine },
  effortChipValue: { color: colors.inkFaint, fontSize: 12, fontWeight: '600' },
  effortChipValueActive: { color: colors.lifeDeep },
  effortLead: { marginBottom: spacing.sm, color: colors.inkFaint, fontSize: typography.size.label, lineHeight: 17 },
  effortRow: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft },
  effortRowCopy: { flex: 1 },
  effortRowTitle: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  effortRowLabel: { color: colors.ink, fontSize: typography.size.bodyLarge },
  effortRowHint: { marginTop: 2, color: colors.inkFaint, fontSize: typography.size.meta },
  effortDefaultBadge: { overflow: 'hidden', paddingHorizontal: 5, paddingVertical: 1, borderRadius: 4, backgroundColor: colors.lifeLight, color: colors.life, fontSize: typography.size.caption, fontWeight: '600' },
  sendButton: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: colors.life },
  sendButtonInactive: { backgroundColor: colors.controlDisabled },
  disabled: { opacity: 0.45 },
  pressed: PRESS_BUTTON,
  rowPressed: PRESS_ROW,
  citationSheet: { maxHeight: '60%', paddingHorizontal: spacing.lg, paddingBottom: spacing.xl },
  citationPreviewBody: { minHeight: 0, flexShrink: 1, paddingTop: 4 },
  citationPreviewHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  citationPreviewOrigin: { color: colors.inkSoft, fontSize: 12, fontWeight: '600' },
  citationPreviewDate: { marginLeft: 'auto', color: colors.inkFaint, fontSize: 12, ...TABULAR_NUMS },
  citationPreviewTitle: { marginTop: 10, color: colors.ink, fontFamily: typography.display, fontSize: 20, lineHeight: 28 },
  citationPreviewPeople: { marginTop: 6, color: colors.life, fontSize: 12, fontWeight: '600' },
  citationSnippetScroll: { minHeight: 0, flexGrow: 0, flexShrink: 1, marginTop: 12, padding: 12, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.paper },
  citationSnippetText: { color: colors.inkSoft, fontSize: 14, lineHeight: 22 },
  citationJumpButton: { marginTop: 16, minHeight: 44, paddingHorizontal: 16, borderRadius: 12, backgroundColor: colors.life, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  citationJumpText: { color: colors.onLife, fontSize: 14, fontWeight: '600' },
  sheet: { maxHeight: '76%', paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  sheetTitle: { paddingTop: spacing.xs, paddingBottom: spacing.md, color: colors.ink, fontFamily: typography.display, fontSize: 21 },
  sheetList: { minHeight: 0, flexGrow: 0, flexShrink: 1 },
  sheetSection: { paddingTop: spacing.md, paddingBottom: spacing.xs, color: colors.inkFaint, fontSize: typography.size.label },
  historyRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft },
  historyRowMain: { flex: 1, minWidth: 0, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  historyRowLast: { borderBottomWidth: 0 },
  historyTitle: { flex: 1, color: colors.ink, fontSize: typography.size.bodyLarge },
  historyTime: { color: colors.inkFaint, fontSize: typography.size.meta, ...TABULAR_NUMS },
  historyMore: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  desktopHistorySidebar: { width: '100%', flex: 1, minHeight: 0, paddingHorizontal: 10, paddingTop: 12, borderRightWidth: 1, borderRightColor: colors.line, backgroundColor: colors.sheet },
  desktopHistoryHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, paddingHorizontal: 4 },
  desktopHistoryHeaderActions: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  desktopHistoryTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 15, fontWeight: '600' },
  desktopHistoryScroll: { flex: 1 },
  desktopHistorySection: { marginTop: 12, marginBottom: 4, paddingHorizontal: 8, color: colors.inkFaint, fontSize: 11, fontWeight: '500' },
  desktopHistoryRow: { flexDirection: 'row', alignItems: 'center', borderRadius: 8, paddingLeft: 8, marginBottom: 2 },
  desktopHistoryRowActive: { backgroundColor: colors.lifeLight },
  desktopHistoryMain: { flex: 1, minWidth: 0, minHeight: 40, justifyContent: 'center', paddingVertical: 6 },
  desktopHistoryConversationTitle: { color: colors.inkSoft, fontSize: 13, fontWeight: '500' },
  desktopHistoryConversationTitleActive: { color: colors.lifeDeep, fontWeight: '600' },
  desktopHistoryTime: { marginTop: 1, color: colors.inkFaint, fontSize: 10.5 },
  desktopHistoryMore: { width: 26, height: 28, alignItems: 'center', justifyContent: 'center' },
  desktopHistoryEmpty: { marginTop: spacing.lg, paddingHorizontal: 8, color: colors.inkFaint, fontSize: typography.size.meta },
  desktopHistoryClear: { minHeight: 36, alignItems: 'center', justifyContent: 'center', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  desktopHistoryClearText: { color: colors.inkFaint, fontSize: typography.size.meta },
  sheetEmpty: { paddingVertical: spacing.xl, color: colors.inkFaint, fontSize: typography.size.body },
  sheetFoot: { paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.lineSoft },
  sheetNote: { color: colors.inkFaint, fontSize: typography.size.label, lineHeight: 17 },
  sheetDangerRow: { marginTop: spacing.md, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.dangerLight },
  sheetDanger: { color: colors.danger, fontSize: typography.size.bodyLarge, fontWeight: '600' },
}));
