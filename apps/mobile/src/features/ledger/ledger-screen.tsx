import { useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ActivityIndicator, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { TextInputKeyPressEvent } from 'react-native';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import type { DayKey, LedgerTransaction, LedgerTransactionType } from '@still-alive/types';
import { useAppState } from '../../application/state/app-state';
import { useAi } from '../../application/ai/ai-provider';
import { buildLedgerParseMessages, parseLedgerParseResponse } from '../../application/ai/ai-tasks';
import type { LedgerParseResult } from '../../application/ai/ai-tasks';
import { aiErrorMessage } from '../ai/ai-copy';
import { isAiRequestError } from '../../infrastructure/ai/ai-types';
import { feedback } from '../../shared/feedback';
import { DraggableBottomSheet } from '../../shared/components/draggable-bottom-sheet';
import { DesktopContextMenu } from '../../shared/components/desktop-context-menu';
import { ToolPageHeader, ToolPageHeaderTextAction } from '../../shared/components/tool-page-header';
import { createThemedStyles, floatingShadow, TABULAR_NUMS, withAlpha } from '../../shared/theme/app-theme';
import { LEDGER_CATEGORIES } from './domain/ledger-categories';
import { DatePickerField } from '../people/date-time-picker';
import type { DateParts } from '../people/date-time-picker';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';
import { useVoiceDictation } from '../../application/voice-input/use-voice-dictation';
import { useVoiceModel } from '../../application/voice-input/voice-model-provider';
import { composeTextDictation, createTextDictationSnapshot } from '../../application/voice-input/text-dictation';
import type { TextDictationSnapshot } from '../../application/voice-input/text-dictation';
import VoiceInputButton from '../../shared/components/voice-input-button';
import DictationBar from '../../shared/components/dictation-bar';


const AMOUNT_KEYPAD_ROWS = [['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9'], ['0', '.']] as const;
const KEYPAD_HEIGHT = 200;
const KEYPAD_ROW_GAP = spacing.xs;
const KEYPAD_ROW_HEIGHT = (KEYPAD_HEIGHT - KEYPAD_ROW_GAP * (AMOUNT_KEYPAD_ROWS.length - 1)) / AMOUNT_KEYPAD_ROWS.length;
const AI_ENTRY_EXAMPLES = ['打车 18', '咖啡 25'] as const;
type Filter = 'all' | LedgerTransactionType;

export default function LedgerScreen() {
  const router = useRouter();
  const desktop = isDesktopShell();
  const { editId } = useLocalSearchParams<{ editId?: string }>();
  const { createLedgerTransaction, deleteLedgerTransaction, ledgerTransactions, today, updateLedgerTransaction } = useAppState();
  const [activeMonth, setActiveMonth] = useState(today.slice(0, 7));
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<LedgerTransaction | null>(null);
  const [actionTransaction, setActionTransaction] = useState<LedgerTransaction | null>(null);
  const [contextMenu, setContextMenu] = useState<{ transaction: LedgerTransaction; x: number; y: number } | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const ai = useAi();
  const [aiEntryOpen, setAiEntryOpen] = useState(false);
  const [aiEntryText, setAiEntryText] = useState('');
  const [aiEntryBusy, setAiEntryBusy] = useState(false);
  const [aiEntryError, setAiEntryError] = useState<string | null>(null);
  const [aiEntryFocused, setAiEntryFocused] = useState(false);
  const [aiDraft, setAiDraft] = useState<LedgerParseResult | null>(null);
  const aiParseAbortRef = useRef<AbortController | null>(null);
  const closeAiEntryRef = useRef<() => void>(() => undefined);
  const parseAiEntryRef = useRef<() => Promise<void>>(async () => undefined);
  const [aiEntryHovered, setAiEntryHovered] = useState<string | null>(null);
  const handledEditIdRef = useRef<string | null>(null);
  const aiEntryInputRef = useRef<TextInput>(null);
  const aiEntrySelectionRef = useRef<{ start: number; end: number }>({ start: 0, end: 0 });
  const aiEntrySelectionKnownRef = useRef(false);
  const [aiEntryForcedSelection, setAiEntryForcedSelection] = useState<{ start: number; end: number } | null>(null);
  const voiceSnapshotRef = useRef<TextDictationSnapshot | null>(null);
  const voiceCommittedRef = useRef(false);
  const voicePhaseRef = useRef<'idle' | 'preparing' | 'listening' | 'finishing'>('idle');
  const voiceModel = useVoiceModel();
  const voiceDictation = useVoiceDictation({
    onFinal: (finalText) => {
      voiceCommittedRef.current = true;
      setAiEntryError(null);
      const snapshot = voiceSnapshotRef.current;
      if (!snapshot) {
        setAiEntryText(finalText);
        return;
      }
      const committed = composeTextDictation(snapshot, finalText);
      setAiEntryText(committed.value);
      aiEntrySelectionRef.current = { start: committed.caret, end: committed.caret };
      setAiEntryForcedSelection({ start: committed.caret, end: committed.caret });
      requestAnimationFrame(() => aiEntryInputRef.current?.focus());
    },
  });
  const voiceActive = voiceDictation.phase !== 'idle';
  const voicePreview = voiceSnapshotRef.current ? composeTextDictation(voiceSnapshotRef.current, voiceDictation.text) : null;
  const aiEntryHasText = Boolean(aiEntryText.trim());

  useEffect(() => {
    if (voiceDictation.phase === 'preparing') voiceCommittedRef.current = false;
    const previous = voicePhaseRef.current;
    if (voiceDictation.phase === 'idle' && previous !== 'idle') {
      if (!voiceCommittedRef.current && voiceSnapshotRef.current && (previous === 'listening' || previous === 'finishing') && aiEntryOpen) {
        const snapshot = voiceSnapshotRef.current;
        aiEntrySelectionRef.current = { start: snapshot.start, end: snapshot.end };
        setAiEntryForcedSelection({ start: snapshot.start, end: snapshot.end });
        requestAnimationFrame(() => aiEntryInputRef.current?.focus());
      }
      voiceSnapshotRef.current = null;
    }
    voicePhaseRef.current = voiceDictation.phase;
  }, [aiEntryOpen, voiceDictation.phase]);

  useEffect(() => {
    if (!aiEntryForcedSelection) return;
    const timer = setTimeout(() => setAiEntryForcedSelection(null), 200);
    return () => clearTimeout(timer);
  }, [aiEntryForcedSelection]);

  useEffect(() => {
    if (!editId || handledEditIdRef.current === editId) return;
    const target = ledgerTransactions.find((item) => item.id === editId);
    if (!target) return;
    handledEditIdRef.current = editId;
    setActiveMonth(target.dayKey.slice(0, 7));
    setAiDraft(null);
    setEditing(target);
    setFormOpen(true);
  }, [editId, ledgerTransactions]);

  const monthTransactions = useMemo(() => ledgerTransactions.filter((item) => item.dayKey.startsWith(activeMonth)), [activeMonth, ledgerTransactions]);
  const visibleTransactions = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return monthTransactions.filter((item) => {
      if (filter !== 'all' && item.type !== filter) return false;
      if (!query) return true;
      return `${item.category} ${item.note ?? ''} ${item.dayKey} ${(item.amountCents / 100).toFixed(2)}`.toLocaleLowerCase().includes(query);
    });
  }, [filter, monthTransactions, search]);
  const summary = useMemo(() => ({
    expense: monthTransactions.filter((item) => item.type === 'expense').reduce((sum, item) => sum + item.amountCents, 0),
    income: monthTransactions.filter((item) => item.type === 'income').reduce((sum, item) => sum + item.amountCents, 0),
  }), [monthTransactions]);
  const categoryTotals = useMemo(() => {
    const totals = new Map<string, number>();
    for (const item of monthTransactions) if (item.type === 'expense') totals.set(item.category, (totals.get(item.category) ?? 0) + item.amountCents);
    const items = [...totals.entries()].sort(([, left], [, right]) => right - left);
    return { items, max: items[0]?.[1] ?? 0 };
  }, [monthTransactions]);
  const groups = useMemo(() => {
    const grouped = new Map<DayKey, LedgerTransaction[]>();
    for (const item of visibleTransactions) grouped.set(item.dayKey, [...(grouped.get(item.dayKey) ?? []), item]);
    return [...grouped.entries()].sort(([left], [right]) => right.localeCompare(left));
  }, [visibleTransactions]);

  const clearAiEntryDraft = () => {
    setAiEntryText('');
    setAiEntryError(null);
    setAiEntryFocused(false);
    setAiEntryForcedSelection(null);
    aiEntrySelectionKnownRef.current = false;
    aiEntrySelectionRef.current = { start: 0, end: 0 };
  };

  const openCreate = () => { setAiDraft(null); setEditing(null); setFormOpen(true); };
  const openEdit = (transaction: LedgerTransaction) => { setAiDraft(null); setEditing(transaction); setFormOpen(true); };
  const closeForm = () => {
    Keyboard.dismiss();
    setFormOpen(false);
    if (aiDraft) clearAiEntryDraft();
    setAiDraft(null);
  };
  const editActionTransaction = () => {
    const transaction = actionTransaction;
    setActionTransaction(null);
    if (transaction) openEdit(transaction);
  };
  const confirmDeleteTransaction = (transaction: LedgerTransaction) => {
    feedback.alert('删除这笔账单？', '删除后无法恢复。', [
      { text: '取消', style: 'cancel' },
      { text: '删除', style: 'destructive', onPress: () => void deleteLedgerTransaction(transaction.id).catch((cause) => feedback.alert('删除失败', cause instanceof Error ? cause.message : '请稍后重试。')) },
    ]);
  };
  const deleteActionTransaction = () => {
    const transaction = actionTransaction;
    setActionTransaction(null);
    if (!transaction) return;
    confirmDeleteTransaction(transaction);
  };
  const closeAiEntry = () => {
    aiParseAbortRef.current?.abort();
    if (voiceDictation.busy) voiceDictation.cancel();
    Keyboard.dismiss();
    clearAiEntryDraft();
    setAiEntryHovered(null);
    setAiEntryOpen(false);
  };

  const startAiEntryVoice = () => {
    if (voiceDictation.busy || aiEntryBusy) return;
    setAiEntryError(null);
    voiceSnapshotRef.current = createTextDictationSnapshot(aiEntryText, aiEntrySelectionKnownRef.current ? aiEntrySelectionRef.current : null);
    voiceCommittedRef.current = false;
    Keyboard.dismiss();
    void voiceDictation.start();
  };

  const selectAiSample = (sample: string) => {
    setAiEntryText(sample);
    setAiEntryError(null);
    aiEntrySelectionRef.current = { start: sample.length, end: sample.length };
    aiEntrySelectionKnownRef.current = true;
    setAiEntryForcedSelection({ start: sample.length, end: sample.length });
    requestAnimationFrame(() => aiEntryInputRef.current?.focus());
  };

  const editAiEntrySource = () => {
    if (!aiDraft) return;
    const end = aiEntryText.length;
    setFormOpen(false);
    setEditing(null);
    setAiDraft(null);
    setAiEntryError(null);
    setAiEntryForcedSelection({ start: end, end });
    setAiEntryOpen(true);
    requestAnimationFrame(() => aiEntryInputRef.current?.focus());
  };

  closeAiEntryRef.current = closeAiEntry;

  const parseAiEntry = async () => {
    const text = aiEntryText.trim();
    if (!text || aiEntryBusy || voiceDictation.busy) return;
    if (!ai.enabled) {
      setAiEntryError('AI 功能未启用，暂时无法识别。');
      return;
    }
    setAiEntryBusy(true);
    setAiEntryError(null);
    const controller = new AbortController();
    aiParseAbortRef.current = controller;
    try {
      const result = await ai.chat(buildLedgerParseMessages({ text, today, categories: LEDGER_CATEGORIES }), { taskId: 'ledger.parse', maxOutputTokens: 300, temperature: 0.2, reasoningEffort: 'off', signal: controller.signal });
      const parsed = parseLedgerParseResponse(result.text, { today, categories: LEDGER_CATEGORIES });
      if (!parsed) {
        setAiEntryError('没看懂这句话。换成“昨天午饭 32”这样的说法试试。');
        requestAnimationFrame(() => aiEntryInputRef.current?.focus());
        return;
      }
      setAiEntryOpen(false);
      setAiEntryFocused(false);
      setEditing(null);
      setAiDraft(parsed);
      setFormOpen(true);
    } catch (cause) {
      if (!(isAiRequestError(cause) && cause.code === 'cancelled')) {
        setAiEntryError(`识别失败：${aiErrorMessage(cause)}`);
        requestAnimationFrame(() => aiEntryInputRef.current?.focus());
      }
    } finally {
      setAiEntryBusy(false);
      aiParseAbortRef.current = null;
    }
  };

  parseAiEntryRef.current = parseAiEntry;

  useEffect(() => {
    if (!desktop || !aiEntryOpen) return;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeAiEntryRef.current();
        return;
      }
      if (event.key !== 'Enter' || (!event.metaKey && !event.ctrlKey)) return;
      event.preventDefault();
      void parseAiEntryRef.current();
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [aiEntryOpen, desktop]);

  const aiEntryKeyboardHint = desktop && typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform) ? '↩ 识别 · ⇧↩ 换行' : 'Enter 识别 · Shift+Enter 换行';

  const handleAiEntryKeyPress = (event: TextInputKeyPressEvent): void => {
    const native = event.nativeEvent as TextInputKeyPressEvent['nativeEvent'] & {
      ctrlKey?: boolean;
      metaKey?: boolean;
      shiftKey?: boolean;
      isComposing?: boolean;
      keyCode?: number;
    };
    if (native.key !== 'Enter' || native.shiftKey || native.ctrlKey || native.metaKey || native.isComposing || native.keyCode === 229) return;
    event.preventDefault();
    void parseAiEntry();
  };

  const moveMonth = (offset: number) => setActiveMonth(shiftMonth(activeMonth, offset));

  return <SafeAreaView edges={['top']} style={styles.safeArea}>
    <ToolPageHeader
      onBack={() => router.back()}
      right={desktop ? (
        <View style={styles.headerActions}>
          {ai.enabled ? <ToolPageHeaderTextAction label="一句话记账" onPress={() => { setAiEntryHovered(null); setAiEntryOpen(true); }} /> : null}
          <ToolPageHeaderTextAction accessibilityLabel="查看账本汇总" label="汇总" onPress={() => router.push('/ledger-summary')} />
          <ToolPageHeaderTextAction emphasized label="记一笔" onPress={openCreate} />
        </View>
      ) : <ToolPageHeaderTextAction accessibilityLabel="查看账本汇总" label="汇总" onPress={() => router.push('/ledger-summary')} />}
      title="账本"
    />
    {desktop ? (
      <ScrollView contentContainerStyle={styles.desktopContent} showsVerticalScrollIndicator={false}>
        <View style={styles.desktopStats}>
          <LedgerStat label="本月支出" note={`${monthTransactions.filter((item) => item.type === 'expense').length} 笔`} value={summary.expense} />
          <LedgerStat label="本月收入" note={`${monthTransactions.filter((item) => item.type === 'income').length} 笔`} tone="income" value={summary.income} />
          <LedgerStat label="本月结余" tone="balance" value={summary.income - summary.expense} />
        </View>
        <View style={styles.desktopToolbar}>
          <View style={styles.monthSwitcher}>
            <Pressable accessibilityLabel="上个月" accessibilityRole="button" onPress={() => moveMonth(-1)} style={({ pressed }) => [styles.monthArrow, pressed && styles.pressed]}><SymbolView name={{ android: 'chevron_left', ios: 'chevron.left', web: 'chevron_left' }} style={{ pointerEvents: 'none' }} size={18} tintColor={colors.inkSoft} type="hierarchical" /></Pressable>
            <Text style={styles.desktopMonthTitle}>{formatMonth(activeMonth)}</Text>
            <Pressable accessibilityLabel="下个月" accessibilityRole="button" onPress={() => moveMonth(1)} style={({ pressed }) => [styles.monthArrow, pressed && styles.pressed]}><SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} style={{ pointerEvents: 'none' }} size={18} tintColor={colors.inkSoft} type="hierarchical" /></Pressable>
            {activeMonth !== today.slice(0, 7) ? <Pressable accessibilityRole="button" onPress={() => setActiveMonth(today.slice(0, 7))} style={({ pressed }) => [styles.monthReset, pressed && styles.pressed]}><Text style={styles.monthResetText}>回到本月</Text></Pressable> : null}
          </View>
          <View style={styles.desktopToolbarSpacer} />
          <View accessibilityRole="search" style={styles.desktopSearch}>
            <SymbolView name={{ android: 'search', ios: 'magnifyingglass', web: 'search' }} size={15} tintColor={colors.inkFaint} type="hierarchical" />
            <TextInput onChangeText={setSearch} placeholder="搜索分类、备注或金额" placeholderTextColor={colors.inkFaint} style={styles.desktopSearchInput} value={search} />
            {search ? <Pressable accessibilityLabel="清除搜索" accessibilityRole="button" onPress={() => setSearch('')} style={styles.searchClear}><SymbolView name={{ android: 'cancel', ios: 'xmark.circle.fill', web: 'cancel' }} size={15} tintColor={colors.inkFaint} type="hierarchical" /></Pressable> : null}
          </View>
          <View style={styles.desktopFilters}>{(['all', 'expense', 'income'] as const).map((item) => <Pressable accessibilityRole="button" accessibilityState={{ selected: filter === item }} key={item} onPress={() => setFilter(item)} style={[styles.desktopFilter, filter === item && styles.desktopFilterActive]}><Text style={[styles.desktopFilterText, filter === item && styles.desktopFilterTextActive]}>{item === 'all' ? '全部' : item === 'expense' ? '支出' : '收入'}</Text></Pressable>)}</View>
        </View>
        <View style={styles.desktopGrid}>
          <DesktopLedgerTable items={visibleTransactions} hasMonthTransactions={monthTransactions.length > 0} onContextMenu={(transaction, x, y) => setContextMenu({ transaction, x, y })} onMore={setActionTransaction} onPress={openEdit} />
          <View style={styles.desktopAside}>
            <View style={styles.desktopAsideHead}>
              <Text style={styles.desktopAsideTitle}>支出构成</Text>
              <Text style={styles.desktopAsideTotal}>{formatMoney(summary.expense)}</Text>
            </View>
            {categoryTotals.items.length ? categoryTotals.items.slice(0, 8).map(([name, value]) => {
              const percent = summary.expense ? value / summary.expense : 0;
              return <View key={name} style={styles.desktopCategory}>
                <View style={styles.desktopCategoryTop}>
                  <Text numberOfLines={1} style={styles.desktopCategoryName}>{name}</Text>
                  <Text style={styles.desktopCategoryPercent}>{Math.round(percent * 100)}%</Text>
                  <Text style={styles.desktopCategoryValue}>{formatMoney(value)}</Text>
                </View>
                <View style={styles.desktopCategoryTrack}><View style={[styles.desktopCategoryFill, { width: `${Math.max(5, percent * 100)}%` }]} /></View>
              </View>;
            }) : <Text style={styles.desktopAsideEmpty}>本月还没有支出。</Text>}
          </View>
        </View>
      </ScrollView>
    ) : (
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.summaryCard}>
        <View style={styles.summaryHeader}><Text style={styles.summaryTitle}>{formatMoney(summary.expense)}</Text><Text style={styles.summaryLabel}>本月支出</Text></View>
        <View style={styles.summaryStats}><SummaryStat label="收入" value={summary.income} /><View style={styles.summaryDivider} /><SummaryStat label="结余" value={summary.income - summary.expense} /></View>
      </View>

      {ai.enabled ? <Pressable accessibilityRole="button" onPress={() => setAiEntryOpen(true)} style={({ pressed }) => [styles.quickCard, pressed && styles.pressed]}>
        <View style={styles.quickIcon}><SymbolView name={{ android: 'auto_awesome', ios: 'sparkles', web: 'auto_awesome' }} size={17} tintColor={colors.life} type="hierarchical" /></View>
        <View style={styles.quickCopy}><Text style={styles.quickTitle}>一句话记账</Text></View>
        <SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} style={{ pointerEvents: 'none' }} size={18} tintColor={colors.inkFaint} type="hierarchical" />
      </Pressable> : null}

      <View style={styles.monthRow}><Pressable accessibilityLabel="上个月" accessibilityRole="button" onPress={() => moveMonth(-1)} style={styles.monthButton}><SymbolView name={{ android: 'chevron_left', ios: 'chevron.left', web: 'chevron_left' }} style={{ pointerEvents: 'none' }} size={18} tintColor={colors.life} type="hierarchical" /></Pressable><Text style={styles.monthTitle}>{formatMonth(activeMonth)}</Text><Pressable accessibilityLabel="下个月" accessibilityRole="button" onPress={() => moveMonth(1)} style={styles.monthButton}><SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} style={{ pointerEvents: 'none' }} size={18} tintColor={colors.life} type="hierarchical" /></Pressable></View>
      <View style={styles.filters}>{(['all', 'expense', 'income'] as const).map((item) => <Pressable accessibilityRole="button" accessibilityState={{ selected: filter === item }} key={item} onPress={() => setFilter(item)} style={[styles.filter, filter === item && styles.filterActive]}><Text style={[styles.filterText, filter === item && styles.filterTextActive]}>{item === 'all' ? '全部' : item === 'expense' ? '支出' : '收入'}</Text></Pressable>)}</View>

      {categoryTotals.items.length ? <View style={styles.categorySummary}><Text style={styles.categorySummaryTitle}>本月支出构成</Text>{categoryTotals.items.slice(0, 6).map(([name, value]) => <View key={name} style={styles.categorySummaryRow}><View style={styles.categorySummaryMeta}><Text style={styles.categorySummaryName}>{name}</Text><Text style={styles.categorySummaryValue}>{formatMoney(value)}</Text></View><View style={styles.categoryBar}><View style={[styles.categoryBarFill, { width: `${Math.max(8, (value / categoryTotals.max) * 100)}%` }]} /></View></View>)}</View> : null}

      {groups.length ? groups.map(([dayKey, items]) => <View key={dayKey} style={styles.dayGroup}><Text style={styles.dayTitle}>{formatDay(dayKey)}</Text>{items.map((item) => <TransactionRow key={item.id} item={item} onMore={() => setActionTransaction(item)} onPress={() => openEdit(item)} />)}</View>) : <View style={styles.empty}><Text style={styles.emptyTitle}>{monthTransactions.length ? '没有符合条件的账单' : '还没有账单'}</Text>{monthTransactions.length ? <Text style={styles.emptyText}>换一个筛选条件试试。</Text> : null}</View>}
    </ScrollView>
    )}
    {desktop ? null : <Pressable accessibilityLabel="记一笔" accessibilityRole="button" onPress={openCreate} style={({ pressed }) => [styles.floatingAdd, pressed && styles.pressed]}><SymbolView name={{ android: 'add', ios: 'plus', web: 'add' }} style={{ pointerEvents: 'none' }} size={16} tintColor={colors.onLife} type="hierarchical" /><Text style={styles.floatingAddText}>记一笔</Text></Pressable>}
    <DraggableBottomSheet accessibilityLabel="账单操作，向下拖动关闭" accessibilityRole="menu" onClose={() => setActionTransaction(null)} open={Boolean(actionTransaction)} sheetStyle={styles.actionSheet}>
      <View style={styles.actionHeader}><Text style={styles.actionLabel}>账本</Text><Text numberOfLines={1} style={styles.actionTitle}>{actionTransaction?.category ?? '账单操作'}</Text><Text style={styles.actionMeta}>{actionTransaction ? `${actionTransaction.type === 'expense' ? '支出' : '收入'} ${formatMoney(actionTransaction.amountCents)}` : ''}</Text></View>
      <LedgerActionOption icon={{ android: 'edit', ios: 'pencil', web: 'edit' }} label="编辑" onPress={editActionTransaction} />
      <LedgerActionOption destructive icon={{ android: 'delete_outline', ios: 'trash', web: 'delete_outline' }} label="删除" onPress={deleteActionTransaction} />
      <Pressable accessibilityRole="button" onPress={() => setActionTransaction(null)} style={({ pressed }) => [styles.actionCancel, pressed && styles.pressed]}><Text style={styles.actionCancelText}>取消</Text></Pressable>
    </DraggableBottomSheet>
    <DraggableBottomSheet
      accessibilityLabel="一句话记账"
      desktopSheetStyle={desktop ? styles.aiDesktopSheet : undefined}
      keyboardAvoiding
      onClose={closeAiEntry}
      open={aiEntryOpen}
      sheetStyle={styles.aiSheet}
    >
      <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={[styles.aiSheetHeader, desktop && styles.aiDesktopSheetHeader]}>
          <View style={styles.aiHeaderRow}>
            <View style={styles.aiTitleGroup}>
              <SymbolView name={{ android: 'auto_awesome', ios: 'sparkles', web: 'auto_awesome' }} size={18} tintColor={colors.life} type="hierarchical" />
              <Text style={[styles.aiSheetTitle, desktop && styles.aiDesktopSheetTitle]}>一句话记账</Text>
            </View>
            <Pressable
              accessibilityLabel="取消并关闭一句话记账"
              accessibilityRole="button"
              onHoverIn={() => setAiEntryHovered('cancel')}
              onHoverOut={() => setAiEntryHovered(null)}
              onPress={closeAiEntry}
              style={({ pressed }) => [styles.aiClose, aiEntryHovered === 'cancel' && styles.aiCloseHover, pressed && styles.pressed]}
            >
              <Text style={styles.aiCloseText}>取消</Text>
            </Pressable>
          </View>
        </View>
        {desktop ? <Text style={styles.aiDesktopFieldLabel}>花销描述</Text> : null}
        <View style={[styles.aiComposer, desktop && styles.aiDesktopComposer, (voiceActive || aiEntryFocused) && styles.aiComposerActive]}>
          {voiceActive ? (
            <View style={styles.aiPreview} testID="ledger-dictation-preview">
              {voicePreview && voicePreview.value.length > 0 ? (
                <Text style={styles.aiPreviewText}>
                  {voicePreview.before}
                  <Text style={styles.aiPreviewHighlight}>{voicePreview.dictation}</Text>
                  {voicePreview.after}
                </Text>
              ) : <Text style={styles.aiPreviewPlaceholder}>正在听写…</Text>}
            </View>
          ) : (
            <TextInput
              accessibilityHint="例如：昨天午饭 32"
              accessibilityLabel="花销描述"
              autoFocus
              editable={!aiEntryBusy}
              multiline
              onBlur={() => setAiEntryFocused(false)}
              onChangeText={(text) => { setAiEntryText(text); setAiEntryError(null); aiEntrySelectionKnownRef.current = false; }}
              onFocus={() => setAiEntryFocused(true)}
              onKeyPress={desktop ? handleAiEntryKeyPress : undefined}
              onSelectionChange={(event) => {
                aiEntrySelectionRef.current = event.nativeEvent.selection;
                aiEntrySelectionKnownRef.current = true;
              }}
              onSubmitEditing={() => { if (!desktop) void parseAiEntry(); }}
              placeholder="例如：昨天午饭 32"
              placeholderTextColor={colors.inkFaint}
              ref={aiEntryInputRef}
              returnKeyType={desktop ? 'default' : 'send'}
              selection={aiEntryForcedSelection ?? undefined}
              style={styles.aiInput}
              submitBehavior={desktop ? 'newline' : 'submit'}
              value={aiEntryText}
            />
          )}
          {!voiceActive ? (
            <View style={styles.aiComposerActions}>
              <VoiceInputButton disabled={aiEntryBusy} downloadProgress={voiceModel.phase === 'downloading' ? voiceModel.progress : undefined} onPress={startAiEntryVoice} size={44} testID="ledger-voice-input-button" />
              {aiEntryHasText ? (
                <Pressable
                  accessibilityLabel={aiEntryBusy ? '识别中' : '识别这句话并填入账单'}
                  accessibilityRole="button"
                  disabled={aiEntryBusy}
                  onHoverIn={() => setAiEntryHovered('confirm')}
                  onHoverOut={() => setAiEntryHovered(null)}
                  onPress={() => void parseAiEntry()}
                  style={({ pressed }) => [styles.aiSubmit, aiEntryHovered === 'confirm' && styles.aiSubmitHover, pressed && styles.pressed]}
                >
                  {aiEntryBusy ? <ActivityIndicator color={colors.onLife} size="small" /> : null}
                  <Text style={styles.aiSubmitText}>{aiEntryBusy ? '识别中' : '识别'}</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
        {aiEntryError && !voiceActive ? <Text accessibilityLiveRegion="polite" accessibilityRole="alert" style={[styles.aiError, desktop && styles.aiDesktopInset]}>{aiEntryError}</Text> : null}
        {!voiceActive && !aiEntryHasText ? (
          <View style={[styles.aiExamples, desktop && styles.aiDesktopInset]}>
            <Text style={styles.aiExamplesLabel}>试试</Text>
            {AI_ENTRY_EXAMPLES.map((sample) => (
              <Pressable
                accessibilityLabel={`试试：${sample}`}
                accessibilityRole="button"
                key={sample}
                onHoverIn={() => setAiEntryHovered(`chip:${sample}`)}
                onHoverOut={() => setAiEntryHovered(null)}
                onPress={() => selectAiSample(sample)}
                style={({ pressed }) => [styles.aiChip, aiEntryHovered === `chip:${sample}` && styles.aiChipHover, pressed && styles.pressed]}
              >
                <Text style={styles.aiChipText}>{sample}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        {desktop && !voiceActive ? <Text style={[styles.aiDesktopShortcut, styles.aiDesktopInset]}>{aiEntryKeyboardHint}</Text> : null}
        {voiceActive ? (
          <View style={[styles.aiDictationBarStage, desktop && styles.aiDesktopDictationBarStage]}>
            <DictationBar elapsedMs={voiceDictation.elapsedMs} waveform={voiceDictation.waveform} onCancel={voiceDictation.cancel} onStop={() => void voiceDictation.stop()} />
          </View>
        ) : null}
      </ScrollView>
    </DraggableBottomSheet>
    <TransactionSheet draft={aiDraft} editing={editing} open={formOpen} onClose={closeForm} onEditSource={editAiEntrySource} onCreate={createLedgerTransaction} onUpdate={updateLedgerTransaction} today={today} />
    {contextMenu ? (
      <DesktopContextMenu
        items={[
          { id: 'edit', label: '编辑', onPress: () => openEdit(contextMenu.transaction) },
          { id: 'delete', label: '删除', destructive: true, separatorBefore: true, onPress: () => confirmDeleteTransaction(contextMenu.transaction) },
        ]}
        onClose={() => setContextMenu(null)}
        x={contextMenu.x}
        y={contextMenu.y}
      />
    ) : null}
  </SafeAreaView>;
}

function SummaryStat({ label, value }: { label: string; value: number }) { return <View style={styles.summaryStat}><Text style={styles.summaryStatValue}>{formatMoney(value)}</Text><Text style={styles.summaryStatLabel}>{label}</Text></View>; }

function LedgerStat({ label, note, tone = 'default', value }: { label: string; note?: string; tone?: 'default' | 'income' | 'balance'; value: number }) {
  return <View style={styles.desktopStat}>
    <Text style={styles.desktopStatLabel}>{label}</Text>
    <Text style={[styles.desktopStatValue, tone === 'income' && styles.desktopStatValueIncome, tone === 'balance' && styles.desktopStatValueBalance]}>{formatMoney(value)}</Text>
    {note ? <Text style={styles.desktopStatNote}>{note}</Text> : null}
  </View>;
}

function DesktopLedgerTable({ items, hasMonthTransactions, onContextMenu, onMore, onPress }: { items: LedgerTransaction[]; hasMonthTransactions: boolean; onContextMenu(item: LedgerTransaction, x: number, y: number): void; onMore(item: LedgerTransaction): void; onPress(item: LedgerTransaction): void }) {
  return (
    <View style={styles.ledgerTable}>
      <View style={styles.ledgerTableTitleRow}>
        <Text style={styles.ledgerTableTitle}>本月账单</Text>
        <Text style={styles.ledgerTableCount}>{items.length} 笔</Text>
      </View>
      {!items.length ? (
        <View style={styles.ledgerTableEmpty}>
          <Text style={styles.emptyTitle}>{hasMonthTransactions ? '没有符合条件的账单' : '还没有账单'}</Text>
          <Text style={styles.emptyText}>{hasMonthTransactions ? '换一个筛选条件试试。' : '点击右上角「记一笔」开始记录。'}</Text>
        </View>
      ) : <>
        <View style={styles.ledgerTableHeader}>
          <Text style={[styles.ledgerTableCell, styles.ledgerTableDate]}>日期</Text>
          <Text style={[styles.ledgerTableCell, styles.ledgerTableType]}>类型</Text>
          <Text style={[styles.ledgerTableCell, styles.ledgerTableCategory]}>分类</Text>
          <Text style={[styles.ledgerTableCell, styles.ledgerTableNote]}>备注</Text>
          <Text style={[styles.ledgerTableCell, styles.ledgerTableAmount]}>金额</Text>
          <View style={styles.ledgerTableMore} />
        </View>
        {items.map((item) => <DesktopLedgerRow item={item} key={item.id} onContextMenu={(x, y) => onContextMenu(item, x, y)} onMore={() => onMore(item)} onPress={() => onPress(item)} />)}
      </>}
    </View>
  );
}

function DesktopLedgerRow({ item, onContextMenu, onMore, onPress }: { item: LedgerTransaction; onContextMenu(x: number, y: number): void; onMore(): void; onPress(): void }) {
  const [hovered, setHovered] = useState(false);
  const contextMenuProps = {
    onContextMenu: (event: { preventDefault(): void; clientX: number; clientY: number }) => {
      event.preventDefault();
      onContextMenu(event.clientX, event.clientY);
    },
  };
  return (
    <View style={[styles.ledgerTableRow, hovered && styles.ledgerTableRowHover]} {...(contextMenuProps as object)}>
      <Pressable accessibilityLabel={`${item.type === 'expense' ? '支出' : '收入'} ${formatMoney(item.amountCents)}，${item.category}`} accessibilityRole="button" onHoverIn={() => setHovered(true)} onHoverOut={() => setHovered(false)} onPress={onPress} style={({ pressed }) => [styles.ledgerTableMain, pressed && styles.pressed]}>
        <Text style={[styles.ledgerTableCell, styles.ledgerTableDate]}>{item.dayKey.slice(5).replace('-', '/')}</Text>
        <Text style={[styles.ledgerTableCell, styles.ledgerTableType, item.type === 'income' && styles.ledgerTableIncome]}>{item.type === 'expense' ? '支出' : '收入'}</Text>
        <Text style={[styles.ledgerTableCell, styles.ledgerTableCategory]}>{item.category}</Text>
        <Text numberOfLines={1} style={[styles.ledgerTableCell, styles.ledgerTableNote]}>{item.note || '—'}</Text>
        <Text style={[styles.ledgerTableCell, styles.ledgerTableAmount, item.type === 'income' && styles.ledgerTableIncome]}>{item.type === 'expense' ? '-' : '+'}{formatMoney(item.amountCents)}</Text>
      </Pressable>
      <Pressable accessibilityLabel={`更多账单操作：${item.category}`} accessibilityRole="button" onHoverIn={() => setHovered(true)} onHoverOut={() => setHovered(false)} onPress={onMore} style={({ pressed }) => [styles.ledgerTableMore, pressed && styles.pressed]}>
        <SymbolView name={{ android: 'more_vert', ios: 'ellipsis', web: 'more_vert' }} size={20} tintColor={colors.inkFaint} type="hierarchical" />
      </Pressable>
    </View>
  );
}

function TransactionRow({ item, onMore, onPress }: { item: LedgerTransaction; onMore(): void; onPress(): void }) {
  return <View style={styles.transactionRow}><Pressable accessibilityLabel={`${item.type === 'expense' ? '支出' : '收入'} ${formatMoney(item.amountCents)}，${item.category}`} accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.transactionMain, pressed && styles.pressed]}><View style={[styles.categoryDot, item.type === 'income' && styles.categoryDotIncome]}><Text style={styles.categoryDotText}>{item.category.slice(0, 1)}</Text></View><View style={styles.transactionCopy}><Text style={styles.transactionCategory}>{item.category}</Text>{item.note ? <Text numberOfLines={1} style={styles.transactionNote}>{item.note}</Text> : null}</View><Text style={[styles.transactionAmount, item.type === 'income' && styles.transactionAmountIncome]}>{item.type === 'expense' ? '-' : '+'}{formatMoney(item.amountCents)}</Text></Pressable><Pressable accessibilityLabel={`更多账单操作：${item.category}`} accessibilityRole="button" onPress={onMore} style={({ pressed }) => [styles.moreButton, pressed && styles.pressed]}><SymbolView name={{ android: 'more_vert', ios: 'ellipsis', web: 'more_vert' }} size={20} tintColor={colors.inkFaint} type="hierarchical" /></Pressable></View>;
}

function LedgerActionOption({ destructive = false, icon, label, onPress }: { destructive?: boolean; icon: ComponentProps<typeof SymbolView>['name']; label: string; onPress(): void }) {
  return <Pressable accessibilityRole="menuitem" onPress={onPress} style={({ pressed }) => [styles.actionOption, pressed && styles.pressed]}><SymbolView name={icon} size={20} tintColor={destructive ? colors.danger : colors.ink} type="hierarchical" /><Text style={[styles.actionOptionText, destructive && styles.actionOptionDanger]}>{label}</Text></Pressable>;
}

function TransactionSheet({ draft, editing, open, onClose, onEditSource, onCreate, onUpdate, today }: { draft: LedgerParseResult | null; editing: LedgerTransaction | null; open: boolean; onClose(): void; onEditSource(): void; onCreate(transaction: LedgerTransaction): Promise<void>; onUpdate(transaction: LedgerTransaction): Promise<void>; today: DayKey }) {
  const desktop = isDesktopShell();
  const fromAiDraft = !editing && Boolean(draft);
  const sheetLabel = editing ? '编辑账单' : fromAiDraft ? '确认账单' : '记一笔';
  const saveLabel = editing ? '保存修改' : '保存这笔';
  const formAccessibilityLabel = desktop ? `${sheetLabel}，按 Escape 关闭` : `${sheetLabel}，向下拖动关闭`;
  const [type, setType] = useState<LedgerTransactionType>('expense');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState(LEDGER_CATEGORIES.expense[0]);
  const [dayParts, setDayParts] = useState<DateParts>(() => parseDayKey(today));
  const [note, setNote] = useState('');
  const deleteRepeatRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const deleteLongPressedRef = useRef(false);
  useEffect(() => {
    if (!open) return;
    const initialType = editing?.type ?? draft?.type ?? 'expense';
    setType(initialType); setAmount(editing ? (editing.amountCents / 100).toFixed(2) : draft ? draft.amount.toFixed(2) : ''); setCategory(editing?.category ?? draft?.category ?? LEDGER_CATEGORIES[initialType][0]); setDayParts(parseDayKey(editing?.dayKey ?? (draft?.dayKey as DayKey | undefined) ?? today)); setNote(editing?.note ?? draft?.note ?? '');
    return () => {
      if (deleteRepeatRef.current) clearInterval(deleteRepeatRef.current);
      deleteRepeatRef.current = null;
    };
  }, [draft, editing, open, today]);

  const save = async () => {
    const numericAmount = Number(amount.replace(',', '.'));
    if (!Number.isFinite(numericAmount) || numericAmount <= 0 || numericAmount > 9999999999) { feedback.alert('金额无效', '请输入大于 0 的金额。'); return; }
    const cents = Math.round(numericAmount * 100);
    if (!Number.isSafeInteger(cents) || cents <= 0) { feedback.alert('金额无效', '金额最多保留两位小数。'); return; }
    const dayKey = formatDayKey(dayParts);
    const now = new Date().toISOString();
    const transaction: LedgerTransaction = { id: editing?.id ?? `ledger_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`, type, amountCents: cents, category, dayKey: dayKey as DayKey, note: note.trim() || null, createdAt: editing?.createdAt ?? now, updatedAt: now };
    try { if (editing) await onUpdate(transaction); else await onCreate(transaction); onClose(); } catch (cause) { feedback.alert('保存失败', cause instanceof Error ? cause.message : '请稍后重试。'); }
  };
  if (desktop) return <DraggableBottomSheet accessibilityLabel={formAccessibilityLabel} keyboardAvoiding onClose={onClose} open={open} sheetStyle={styles.desktopSheet}>
    <View style={sheetLayoutStyles.desktopSheetContent}>
      <View style={sheetLayoutStyles.desktopSheetHeader}>
        <Text style={sheetLayoutStyles.desktopSheetTitle}>{sheetLabel}</Text>
        {fromAiDraft ? (
          <Pressable accessibilityLabel="修改原句" accessibilityRole="button" onPress={onEditSource} style={({ pressed }) => [sheetLayoutStyles.editSourceButton, pressed && styles.pressed]}>
            <Text style={sheetLayoutStyles.editSourceText}>改原句</Text>
          </Pressable>
        ) : null}
      </View>
      <View style={sheetLayoutStyles.desktopTopRow}>
        <View style={sheetLayoutStyles.typeRow}>{(['expense', 'income'] as const).map((item) => <Pressable accessibilityRole="button" accessibilityState={{ selected: type === item }} key={item} onPress={() => { if (item === type) return; setType(item); setCategory(LEDGER_CATEGORIES[item][0]); }} style={[sheetLayoutStyles.typeButton, type === item && sheetLayoutStyles.typeButtonActive]}><Text style={[sheetLayoutStyles.typeButtonText, type === item && sheetLayoutStyles.typeButtonTextActive]}>{item === 'expense' ? '支出' : '收入'}</Text></Pressable>)}</View>
        <DatePickerField fieldStyle={[sheetLayoutStyles.compactDateField, sheetLayoutStyles.desktopDateField]} formatValue={(value) => `${value.month} 月 ${value.day} 日`} label="日期" maximumDate={new Date(2100, 11, 31)} onChange={setDayParts} value={dayParts} />
      </View>
      <Text style={sheetLayoutStyles.desktopFieldLabel}>金额</Text>
      <View style={sheetLayoutStyles.desktopAmountField}>
        <Text style={sheetLayoutStyles.desktopCurrency}>¥</Text>
        <TextInput
          accessibilityLabel="账单金额"
          autoFocus
          keyboardType="decimal-pad"
          maxLength={16}
          onChangeText={setAmount}
          onSubmitEditing={() => void save()}
          placeholder="0.00"
          placeholderTextColor={colors.inkFaint}
         style={sheetLayoutStyles.desktopAmountFieldInput}
          value={amount}
        />
      </View>
      <Text style={sheetLayoutStyles.desktopFieldLabel}>分类</Text>
      <View accessibilityLabel={`选择${type === 'expense' ? '支出' : '收入'}分类`} style={sheetLayoutStyles.desktopCategoryGrid}>{LEDGER_CATEGORIES[type].map((item) => <Pressable accessibilityRole="button" accessibilityState={{ selected: category === item }} key={item} onPress={() => setCategory(item)} style={[sheetLayoutStyles.desktopCategoryButton, category === item && sheetLayoutStyles.desktopCategoryButtonActive]}><Text style={[sheetLayoutStyles.desktopCategoryButtonText, category === item && sheetLayoutStyles.desktopCategoryButtonTextActive]}>{item}</Text></Pressable>)}</View>
      <TextInput accessibilityLabel="备注" maxLength={200} onChangeText={setNote} onSubmitEditing={() => Keyboard.dismiss()} placeholder="添加备注（可选）" placeholderTextColor={colors.inkFaint} returnKeyType="done" style={sheetLayoutStyles.desktopNoteInput} value={note} />
      <View style={sheetLayoutStyles.desktopFormActions}>
        <Pressable accessibilityRole="button" onPress={onClose} style={({ pressed }) => [sheetLayoutStyles.desktopCancelButton, pressed && styles.pressed]}><Text style={sheetLayoutStyles.desktopCancelText}>取消</Text></Pressable>
        <Pressable accessibilityLabel={saveLabel} accessibilityRole="button" onPress={() => void save()} style={({ pressed }) => [sheetLayoutStyles.desktopSaveButton, pressed && styles.pressed]}><Text style={sheetLayoutStyles.desktopSaveText}>{saveLabel}</Text></Pressable>
      </View>
    </View>
  </DraggableBottomSheet>;
  return <DraggableBottomSheet accessibilityLabel={formAccessibilityLabel} keyboardAvoiding onClose={onClose} open={open} sheetStyle={styles.sheet}>
    <ScrollView contentContainerStyle={sheetLayoutStyles.sheetScrollContent} keyboardShouldPersistTaps="handled" nestedScrollEnabled showsVerticalScrollIndicator={false} style={sheetLayoutStyles.sheetContent}>
      <View style={sheetLayoutStyles.sheetHeader}>
        <Text style={sheetLayoutStyles.sheetTitle}>{sheetLabel}</Text>
        {fromAiDraft ? (
          <Pressable accessibilityLabel="修改原句" accessibilityRole="button" onPress={onEditSource} style={({ pressed }) => [sheetLayoutStyles.editSourceButton, pressed && styles.pressed]}>
            <Text style={sheetLayoutStyles.editSourceText}>改原句</Text>
          </Pressable>
        ) : null}
      </View>
      <View style={sheetLayoutStyles.controlRow}>
        <View style={sheetLayoutStyles.typeRow}>{(['expense', 'income'] as const).map((item) => <Pressable accessibilityRole="button" accessibilityState={{ selected: type === item }} key={item} onPress={() => { if (item === type) return; setType(item); setCategory(LEDGER_CATEGORIES[item][0]); }} style={[sheetLayoutStyles.typeButton, type === item && sheetLayoutStyles.typeButtonActive]}><Text style={[sheetLayoutStyles.typeButtonText, type === item && sheetLayoutStyles.typeButtonTextActive]}>{item === 'expense' ? '支出' : '收入'}</Text></Pressable>)}</View>
        <DatePickerField fieldStyle={sheetLayoutStyles.compactDateField} formatValue={(value) => `${value.month} 月 ${value.day} 日`} label="日期" maximumDate={new Date(2100, 11, 31)} onChange={setDayParts} value={dayParts} />
      </View>
      <View accessible accessibilityLabel={`金额 ${amount || '0.00'} 元`} style={sheetLayoutStyles.amountDisplay}><Text style={sheetLayoutStyles.currency}>¥</Text><Text adjustsFontSizeToFit minimumFontScale={0.55} numberOfLines={1} style={sheetLayoutStyles.amountText}>{amount || '0.00'}</Text></View>
      <View style={sheetLayoutStyles.amountDivider} />
      <View accessibilityLabel={`选择${type === 'expense' ? '支出' : '收入'}分类`} style={sheetLayoutStyles.categoryGrid}>{LEDGER_CATEGORIES[type].map((item) => <Pressable accessibilityRole="button" accessibilityState={{ selected: category === item }} key={item} onPress={() => setCategory(item)} style={sheetLayoutStyles.categoryButton}><View style={[sheetLayoutStyles.categoryIcon, category === item && sheetLayoutStyles.categoryIconActive]}><Text style={[sheetLayoutStyles.categoryIconText, category === item && sheetLayoutStyles.categoryIconTextActive]}>{item.slice(0, 1)}</Text></View><Text style={[sheetLayoutStyles.categoryButtonText, category === item && sheetLayoutStyles.categoryButtonTextActive]}>{item}</Text></Pressable>)}</View>
      <TextInput accessibilityLabel="备注" maxLength={200} onChangeText={setNote} onSubmitEditing={() => Keyboard.dismiss()} placeholder="添加备注（可选）" placeholderTextColor={colors.inkFaint} returnKeyType="done" style={sheetLayoutStyles.noteInput} value={note} />
      <View style={sheetLayoutStyles.spacer} />
      <View accessibilityLabel="金额键盘" style={sheetLayoutStyles.keypadAndConfirm}>
        <View style={sheetLayoutStyles.keypad}>{AMOUNT_KEYPAD_ROWS.map((row, rowIndex) => <View key={`amount_row_${rowIndex}`} style={sheetLayoutStyles.keypadRow}>{row.map((key) => <Pressable accessibilityLabel={key === '.' ? '小数点' : `数字 ${key}`} accessibilityRole="button" key={key} onPress={() => setAmount((current) => key === '.' ? appendAmountDecimal(current) : appendAmountDigit(current, key))} style={({ pressed }) => [sheetLayoutStyles.keypadKey, key === '0' && sheetLayoutStyles.keypadZeroKey, pressed && styles.pressed]}><Text style={sheetLayoutStyles.keypadKeyText}>{key}</Text></Pressable>)}</View>)}</View>
        <View style={sheetLayoutStyles.keypadActions}><Pressable accessibilityHint="长按连续删除" accessibilityLabel="删除最后一位" accessibilityRole="button" delayLongPress={360} onLongPress={() => { deleteLongPressedRef.current = true; setAmount(deleteAmountDigit); deleteRepeatRef.current = setInterval(() => setAmount(deleteAmountDigit), 80); }} onPress={() => { if (!deleteLongPressedRef.current) setAmount(deleteAmountDigit); deleteLongPressedRef.current = false; }} onPressIn={() => { deleteLongPressedRef.current = false; }} onPressOut={() => { if (deleteRepeatRef.current) clearInterval(deleteRepeatRef.current); deleteRepeatRef.current = null; }} style={({ pressed }) => [sheetLayoutStyles.deleteKey, pressed && styles.pressed]}><Text style={sheetLayoutStyles.deleteKeyText}>⌫</Text></Pressable><Pressable accessibilityLabel={saveLabel} accessibilityRole="button" onPress={() => void save()} style={({ pressed }) => [sheetLayoutStyles.confirmKey, pressed && styles.pressed]}><Text style={sheetLayoutStyles.confirmKeyText}>{saveLabel}</Text></Pressable></View>
      </View>
    </ScrollView>
  </DraggableBottomSheet>;
}

function formatMoney(cents: number): string { return `¥${(cents / 100).toFixed(2)}`; }
function parseDayKey(value: string): DateParts { const [year, month, day] = value.split('-').map(Number); return { year, month, day }; }
function formatDayKey(value: DateParts): DayKey { return `${value.year}-${String(value.month).padStart(2, '0')}-${String(value.day).padStart(2, '0')}` as DayKey; }
function appendAmountDigit(current: string, digit: string): string {
  const decimalLength = current.split('.')[1]?.length ?? 0;
  if (decimalLength >= 2) return current;
  if (!current || current === '0') return current === '0' && digit === '0' ? current : digit;
  return `${current}${digit}`;
}
function appendAmountDecimal(current: string): string { return current.includes('.') ? current : `${current || '0'}.`; }
function deleteAmountDigit(current: string): string { return current.slice(0, -1); }
function formatMonth(month: string): string { const [year, value] = month.split('-'); return `${year} 年 ${Number(value)} 月`; }
function formatDay(dayKey: DayKey): string { const date = new Date(`${dayKey}T00:00:00`); return `${Number(dayKey.slice(5, 7))} 月 ${Number(dayKey.slice(8))} 日 星期${['日', '一', '二', '三', '四', '五', '六'][date.getDay()]}`; }
function shiftMonth(month: string, offset: number): string { const [year, value] = month.split('-').map(Number); const date = new Date(year, value - 1 + offset, 1); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`; }

const sheetLayoutStyles = createThemedStyles(() => ({
  sheetContent: { flex: 1 },
  sheetScrollContent: { flexGrow: 1 },
  sheetHeader: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  sheetTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 22 },
  editSourceButton: { minHeight: 44, paddingHorizontal: spacing.xs, alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  editSourceText: { color: colors.life, fontSize: 14, fontWeight: '700' },
  controlRow: { minHeight: 42, marginTop: spacing.xs, flexDirection: 'row', alignItems: 'stretch', gap: spacing.sm },
  typeRow: { flex: 1, padding: 3, flexDirection: 'row', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet },
  typeButton: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 9 },
  typeButtonActive: { backgroundColor: colors.lifeLight },
  typeButtonText: { color: colors.inkFaint, fontSize: 12 },
  typeButtonTextActive: { color: colors.life, fontWeight: '800' },
  compactDateField: { flex: 0.9, minHeight: 42, marginTop: 0, paddingHorizontal: spacing.sm },
  amountDisplay: { minWidth: 0, minHeight: 56, marginTop: spacing.xs, flexDirection: 'row', alignItems: 'center' },
  currency: { marginRight: spacing.sm, color: colors.ink, fontFamily: typography.display, fontSize: 27 },
  amountText: { minWidth: 0, flex: 1, color: colors.ink, fontFamily: typography.display, fontSize: 44, ...TABULAR_NUMS },
  amountDivider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  categoryGrid: { marginTop: spacing.sm, flexDirection: 'row', flexWrap: 'wrap', rowGap: spacing.xs },
  categoryButton: { width: '25%', height: 54, alignItems: 'center', justifyContent: 'center' },
  categoryIcon: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: colors.sheet },
  categoryIconActive: { backgroundColor: colors.life },
  categoryIconText: { color: colors.inkSoft, fontFamily: typography.display, fontSize: 13 },
  categoryIconTextActive: { color: colors.onLife },
  categoryButtonText: { marginTop: spacing.xs, color: colors.inkFaint, fontSize: 11 },
  categoryButtonTextActive: { color: colors.life, fontWeight: '800' },
  noteInput: { minHeight: 40, paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, color: colors.ink, fontSize: 12, textAlignVertical: 'center' },
  spacer: { minHeight: spacing.xs, flex: 1 },
  keypadAndConfirm: { height: KEYPAD_HEIGHT, marginTop: spacing.xs, flexDirection: 'row', gap: spacing.xs, overflow: 'hidden', borderRadius: 12, backgroundColor: colors.paper },
  keypad: { flex: 3, gap: spacing.xs },
  keypadRow: { flex: 1, flexDirection: 'row', gap: spacing.xs },
  keypadKey: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: colors.sheet },
  keypadZeroKey: { flexGrow: 2, flexShrink: 1, flexBasis: spacing.xs },
  keypadKeyText: { color: colors.ink, fontFamily: typography.mono, fontSize: 21, ...TABULAR_NUMS },
  keypadActions: { flex: 1, gap: spacing.xs },
  deleteKey: { flex: 0, height: KEYPAD_ROW_HEIGHT, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: colors.sheet },
  deleteKeyText: { color: colors.life, fontSize: 21 },
  confirmKey: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: colors.life },
  confirmKeyText: { color: colors.onLife, fontSize: 14, fontWeight: '800', lineHeight: 21, textAlign: 'center' },
  desktopSheetContent: { padding: spacing.xl },
  desktopSheetHeader: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  desktopSheetTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 22 },
  desktopTopRow: { marginTop: spacing.md, flexDirection: 'row', gap: spacing.sm },
  desktopDateField: { flex: 0.8, minHeight: 42, marginTop: 0, paddingHorizontal: spacing.sm },
  desktopFieldLabel: { marginTop: spacing.md, color: colors.inkFaint, fontSize: typography.size.meta, fontWeight: '600' },
  desktopAmountField: { marginTop: spacing.xs, height: 64, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.paper },
  desktopCurrency: { color: colors.inkSoft, fontFamily: typography.display, fontSize: 24 },
  desktopAmountFieldInput: { flex: 1, minWidth: 0, height: 60, padding: 0, color: colors.ink, fontFamily: typography.display, fontSize: 34, ...TABULAR_NUMS },
  desktopCategoryGrid: { marginTop: spacing.xs, flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  desktopCategoryButton: { minHeight: 34, paddingHorizontal: spacing.md, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.sheet },
  desktopCategoryButtonActive: { borderColor: colors.life, backgroundColor: colors.lifeLight },
  desktopCategoryButtonText: { color: colors.inkSoft, fontSize: typography.size.caption },
  desktopCategoryButtonTextActive: { color: colors.lifeDeep, fontWeight: '700' },
  desktopNoteInput: { minHeight: 40, marginTop: spacing.md, paddingHorizontal: spacing.sm, borderWidth: 1, borderColor: colors.line, borderRadius: 8, color: colors.ink, backgroundColor: colors.paper, fontSize: typography.size.caption },
  desktopFormActions: { marginTop: spacing.lg, flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm },
  desktopCancelButton: { minWidth: 72, minHeight: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: colors.sheetSubtle },
  desktopCancelText: { color: colors.inkSoft, fontSize: typography.size.caption, fontWeight: '700' },
  desktopSaveButton: { minWidth: 116, minHeight: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: colors.life },
  desktopSaveText: { color: colors.onLife, fontSize: typography.size.caption, fontWeight: '800' },
}));

const styles = createThemedStyles(() => ({
  safeArea: { flex: 1, backgroundColor: colors.paper }, content: { padding: spacing.lg, paddingBottom: 120 },
  desktopSheet: { padding: 0, backgroundColor: colors.paper },
  ledgerTable: { flex: 1, minWidth: 0, borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet, overflow: 'hidden' },
  ledgerTableHeader: { minHeight: 38, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', backgroundColor: colors.sheetSubtle, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  ledgerTableRow: { minHeight: 50, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft },
  ledgerTableMain: { flex: 1, minWidth: 0, minHeight: 50, flexDirection: 'row', alignItems: 'center' },
  ledgerTableCell: { fontSize: typography.size.meta, color: colors.inkSoft },
  ledgerTableDate: { width: 72, ...TABULAR_NUMS },
  ledgerTableType: { width: 56 },
  ledgerTableCategory: { width: 86 },
  ledgerTableNote: { flex: 1, minWidth: 0, paddingRight: spacing.sm },
  ledgerTableAmount: { width: 110, textAlign: 'right', fontFamily: typography.mono, ...TABULAR_NUMS },
  ledgerTableIncome: { color: colors.life },
  ledgerTableMore: { width: 38, height: 50, alignItems: 'center', justifyContent: 'center' }, headerAdd: { minHeight: 38, paddingHorizontal: spacing.md, alignItems: 'center', justifyContent: 'center', borderRadius: 20, backgroundColor: colors.lifeLight }, headerAddText: { color: colors.life, fontSize: 11, fontWeight: '800' }, summaryCard: { overflow: 'hidden', borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 14, backgroundColor: colors.life }, summaryHeader: { padding: spacing.lg }, summaryTitle: { marginTop: spacing.sm, color: colors.onLife, fontFamily: typography.display, fontSize: 38, ...TABULAR_NUMS }, summaryLabel: { marginTop: 2, color: colors.onLife, fontSize: 11, opacity: 0.85 }, summaryStats: { minHeight: 68, paddingHorizontal: spacing.lg, flexDirection: 'row', alignItems: 'center', backgroundColor: colors.lifeDeep }, summaryStat: { flex: 1 }, summaryStatValue: { color: colors.onLife, fontFamily: typography.mono, fontSize: 16, ...TABULAR_NUMS }, summaryStatLabel: { marginTop: 3, color: colors.onLife, fontSize: 11, opacity: 0.8 }, summaryDivider: { width: StyleSheet.hairlineWidth, height: 32, marginHorizontal: spacing.md, backgroundColor: colors.onLife, opacity: 0.3 }, monthRow: { marginTop: spacing.xl, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, monthTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 22, ...TABULAR_NUMS }, monthButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 20, backgroundColor: colors.sheet }, filters: { marginTop: spacing.md, padding: 3, flexDirection: 'row', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet }, filter: { flex: 1, minHeight: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 9 }, filterActive: { backgroundColor: colors.lifeLight }, filterText: { color: colors.inkFaint, fontSize: 12 }, filterTextActive: { color: colors.life, fontWeight: '700' }, categorySummary: { marginTop: spacing.lg, padding: spacing.md, borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet }, categorySummaryTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 17 }, categorySummaryRow: { marginTop: spacing.md }, categorySummaryMeta: { flexDirection: 'row', justifyContent: 'space-between' }, categorySummaryName: { color: colors.inkSoft, fontSize: 11 }, categorySummaryValue: { color: colors.ink, fontFamily: typography.mono, fontSize: 11, ...TABULAR_NUMS }, categoryBar: { height: 6, marginTop: 5, overflow: 'hidden', borderRadius: 3, backgroundColor: colors.lifeLight }, categoryBarFill: { height: '100%', borderRadius: 3, backgroundColor: colors.life }, dayGroup: { marginTop: spacing.xl }, dayTitle: { marginBottom: spacing.sm, color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, letterSpacing: 0.6, ...TABULAR_NUMS }, transactionRow: { minHeight: 68, marginBottom: spacing.sm, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet }, transactionMain: { flex: 1, minWidth: 0, minHeight: 68, flexDirection: 'row', alignItems: 'center' }, categoryDot: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 19, backgroundColor: colors.lifeLight }, categoryDotIncome: { backgroundColor: colors.sunLight }, categoryDotText: { color: colors.life, fontFamily: typography.display, fontSize: 16 }, transactionCopy: { minWidth: 0, flex: 1, marginLeft: spacing.md }, transactionCategory: { color: colors.ink, fontFamily: typography.display, fontSize: 16 }, transactionNote: { marginTop: 3, color: colors.inkFaint, fontSize: 11 }, transactionAmount: { color: colors.danger, fontFamily: typography.mono, fontSize: 14, fontWeight: '600', ...TABULAR_NUMS }, transactionAmountIncome: { color: colors.life }, moreButton: { width: 42, height: 54, alignItems: 'center', justifyContent: 'center' }, actionSheet: { padding: spacing.lg, paddingBottom: spacing.xxl, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, backgroundColor: colors.sheet }, actionHeader: { minHeight: 72, paddingBottom: spacing.md, justifyContent: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line }, actionLabel: { color: colors.life, fontFamily: typography.mono, fontSize: 11, letterSpacing: 1 }, actionTitle: { marginTop: 3, color: colors.ink, fontFamily: typography.display, fontSize: 18 }, actionMeta: { marginTop: 3, color: colors.inkFaint, fontSize: 11, ...TABULAR_NUMS }, actionOption: { minHeight: 54, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.lineSoft }, actionOptionText: { color: colors.ink, fontSize: 13 }, actionOptionDanger: { color: colors.danger }, actionCancel: { minHeight: 48, marginTop: spacing.md, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.sheetSubtle }, actionCancelText: { color: colors.inkSoft, fontSize: 12, fontWeight: '600' }, empty: { marginTop: spacing.xxl, padding: spacing.xl, alignItems: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet }, emptyTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 20 }, emptyText: { marginTop: spacing.sm, color: colors.inkFaint, fontSize: 12, lineHeight: 18, textAlign: 'center' }, emptyAction: { minHeight: 44, marginTop: spacing.lg, paddingHorizontal: spacing.lg, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.life }, emptyActionText: { color: colors.onLife, fontSize: 12, fontWeight: '700' }, floatingAdd: { position: 'absolute', right: spacing.lg, bottom: spacing.lg, minHeight: 48, paddingHorizontal: spacing.lg, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', borderRadius: 24, backgroundColor: colors.life, ...floatingShadow(), boxShadow: `0px 4px 16px ${withAlpha(colors.life, 0.22)}` }, floatingAddText: { color: colors.onLife, fontSize: 13, fontWeight: '700' }, sheet: { width: '100%', height: '92%', maxHeight: 590, paddingHorizontal: spacing.lg, paddingBottom: spacing.xl, backgroundColor: colors.paper }, pressed: { opacity: 0.68, transform: [{ scale: 0.985 }] },
  quickCard: { minHeight: 60, marginTop: spacing.md, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet },
  quickIcon: { width: 34, height: 34, marginRight: spacing.md, alignItems: 'center', justifyContent: 'center', borderRadius: 17, backgroundColor: colors.lifeLight },
  quickCopy: { minWidth: 0, flex: 1 },
  quickTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 15 },
  aiSheet: { paddingBottom: spacing.xl },
  aiDesktopSheet: { maxWidth: 560, padding: 0, paddingBottom: spacing.xl, backgroundColor: colors.paper },
  aiSheetHeader: { paddingHorizontal: spacing.lg, paddingTop: spacing.xs },
  aiDesktopSheetHeader: { paddingHorizontal: spacing.xl, paddingTop: spacing.xl },
  aiHeaderRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  aiTitleGroup: { minWidth: 0, flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  aiSheetTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 24 },
  aiDesktopSheetTitle: { fontSize: 22 },
  aiClose: { minWidth: 44, minHeight: 44, paddingHorizontal: spacing.xs, alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  aiCloseHover: { backgroundColor: colors.sheetSubtle },
  aiCloseText: { color: colors.inkSoft, fontSize: 15, fontWeight: '600' },
  aiDesktopFieldLabel: { marginTop: spacing.lg, paddingHorizontal: spacing.xl, color: colors.inkFaint, fontSize: 14, fontWeight: '600' },
  aiComposer: { minHeight: 60, marginHorizontal: spacing.lg, marginTop: spacing.md, padding: spacing.sm, paddingLeft: spacing.md, flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm, borderWidth: 1, borderColor: colors.line, borderRadius: 20, backgroundColor: colors.paper },
  aiDesktopComposer: { marginHorizontal: spacing.xl, marginTop: spacing.xs },
  aiComposerActive: { borderColor: colors.life, backgroundColor: colors.sheet },
  aiInput: { minWidth: 0, flex: 1, minHeight: 44, maxHeight: 116, paddingHorizontal: 0, paddingVertical: 10, color: colors.ink, fontSize: 16, lineHeight: 24, textAlignVertical: 'top', backgroundColor: 'transparent' },
  aiComposerActions: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
  aiSubmit: { minWidth: 64, minHeight: 44, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 14, backgroundColor: colors.life },
  aiSubmitHover: { backgroundColor: colors.lifeDeep },
  aiSubmitText: { color: colors.onLife, fontSize: 16, fontWeight: '700' },
  aiPreview: { minWidth: 0, flex: 1, minHeight: 44, paddingVertical: 10, justifyContent: 'center' },
  aiPreviewText: { color: colors.ink, fontSize: 16, lineHeight: 24 },
  aiPreviewPlaceholder: { color: colors.inkFaint, fontSize: 16, lineHeight: 24 },
  aiPreviewHighlight: { backgroundColor: colors.sunLight, color: colors.sunInk },
  aiError: { marginTop: spacing.sm, paddingHorizontal: spacing.lg, color: colors.danger, fontSize: 14, lineHeight: 20 },
  aiExamples: { marginTop: spacing.sm, paddingHorizontal: spacing.lg, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  aiExamplesLabel: { color: colors.inkFaint, fontSize: 14 },
  aiChip: { minHeight: 44, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 22, backgroundColor: colors.paper },
  aiChipHover: { borderColor: colors.lifeLine, backgroundColor: colors.lifeLight },
  aiChipText: { color: colors.inkSoft, fontSize: 14 },
  aiDesktopInset: { paddingHorizontal: spacing.xl },
  aiDictationBarStage: { marginTop: spacing.md, paddingHorizontal: spacing.lg },
  aiDesktopDictationBarStage: { paddingHorizontal: spacing.xl },
  aiDesktopShortcut: { marginTop: spacing.sm, color: colors.inkFaint, fontSize: 12, textAlign: 'right' },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  desktopContent: { paddingHorizontal: 24, paddingTop: spacing.lg, paddingBottom: spacing.xxl },
  desktopStats: { flexDirection: 'row', gap: spacing.md },
  desktopStat: { flex: 1, minWidth: 0, padding: spacing.lg, borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  desktopStatLabel: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: typography.size.meta, letterSpacing: 0.8 },
  desktopStatValue: { marginTop: 6, color: colors.ink, fontFamily: typography.display, fontSize: 30, ...TABULAR_NUMS },
  desktopStatValueIncome: { color: colors.life },
  desktopStatValueBalance: { color: colors.lifeDeep },
  desktopStatNote: { marginTop: 2, color: colors.inkFaint, fontSize: typography.size.meta, ...TABULAR_NUMS },
  desktopToolbar: { marginTop: spacing.lg, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  monthSwitcher: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  monthArrow: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.sheet },
  desktopMonthTitle: { minWidth: 118, textAlign: 'center', color: colors.ink, fontFamily: typography.display, fontSize: 19, ...TABULAR_NUMS },
  monthReset: { marginLeft: spacing.sm, minHeight: 28, paddingHorizontal: spacing.sm, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: colors.lifeLight },
  monthResetText: { color: colors.life, fontSize: typography.size.meta, fontWeight: '700' },
  desktopToolbarSpacer: { flex: 1 },
  desktopSearch: { width: 240, height: 32, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.sheet },
  desktopSearchInput: { flex: 1, minWidth: 0, height: 30, padding: 0, color: colors.ink, fontSize: typography.size.caption },
  searchClear: { padding: 2 },
  desktopFilters: { padding: 2, flexDirection: 'row', gap: 2, borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.sheet },
  desktopFilter: { minWidth: 48, height: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  desktopFilterActive: { backgroundColor: colors.lifeLight },
  desktopFilterText: { color: colors.inkFaint, fontSize: typography.size.meta },
  desktopFilterTextActive: { color: colors.life, fontWeight: '800' },
  desktopGrid: { marginTop: spacing.lg, flexDirection: 'row', alignItems: 'flex-start', gap: spacing.lg },
  desktopAside: { width: 270, padding: spacing.md, borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  desktopAsideHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  desktopAsideTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 16 },
  desktopAsideTotal: { color: colors.inkSoft, fontFamily: typography.mono, fontSize: typography.size.meta, ...TABULAR_NUMS },
  desktopCategory: { marginTop: spacing.md },
  desktopCategoryTop: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.xs },
  desktopCategoryName: { flex: 1, minWidth: 0, color: colors.inkSoft, fontSize: typography.size.caption },
  desktopCategoryPercent: { width: 32, textAlign: 'right', color: colors.inkFaint, fontFamily: typography.mono, fontSize: typography.size.meta, ...TABULAR_NUMS },
  desktopCategoryValue: { width: 70, textAlign: 'right', color: colors.ink, fontFamily: typography.mono, fontSize: typography.size.meta, ...TABULAR_NUMS },
  desktopCategoryTrack: { height: 4, marginTop: 6, overflow: 'hidden', borderRadius: 2, backgroundColor: colors.paper },
  desktopCategoryFill: { height: '100%', borderRadius: 2, backgroundColor: colors.life },
  desktopAsideEmpty: { marginTop: spacing.md, color: colors.inkFaint, fontSize: typography.size.caption },
  ledgerTableTitleRow: { minHeight: 42, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  ledgerTableTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 15 },
  ledgerTableCount: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: typography.size.meta, ...TABULAR_NUMS },
  ledgerTableEmpty: { minHeight: 180, alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  ledgerTableRowHover: { backgroundColor: colors.sheetSubtle },
}));
