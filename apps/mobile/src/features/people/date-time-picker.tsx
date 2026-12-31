import { useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import type { Birthday, BirthdayCalendar } from '@still-alive/types';
import { birthdayForCalendar, birthdaySolarDate, lunarLeapMonth, lunarMonthDayCount } from './person-profile';
import { createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { DraggableBottomSheet } from '../../shared/components/draggable-bottom-sheet';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';

export interface DateParts { year: number; month: number; day: number }

interface DatePickerFieldProps { calendar?: BirthdayCalendar; isLeapMonth?: boolean; label: string; value: DateParts | null; defaultValue?: DateParts; fieldStyle?: StyleProp<ViewStyle>; maximumDate?: Date; formatValue?(value: DateParts, calendar: BirthdayCalendar, isLeapMonth: boolean): string; onChange(value: DateParts, isLeapMonth: boolean): void; onClear?(): void }

const ITEM_HEIGHT = 44;
const VISIBLE_ITEMS = 5;

export function DatePickerField(props: DatePickerFieldProps) {
  return <CalendarDatePickerField key={props.calendar ?? 'solar'} {...props} />;
}

function CalendarDatePickerField({ calendar = 'solar', isLeapMonth = false, label, value, defaultValue, fieldStyle, maximumDate = new Date(), formatValue, onChange, onClear }: DatePickerFieldProps) {
  const [open, setOpen] = useState(false);
  const maximum = birthdayForCalendar(toBirthday({ year: maximumDate.getFullYear(), month: maximumDate.getMonth() + 1, day: maximumDate.getDate() }, 'solar', false), calendar);
  const maximumParts = toDateParts(maximum);
  const [draft, setDraft] = useState(value ?? defaultValue ?? maximumParts);
  const [draftIsLeapMonth, setDraftIsLeapMonth] = useState(calendar === 'lunar' && isLeapMonth);
  useEffect(() => {
    if (!open) return;
    setDraft(value ?? defaultValue ?? maximumParts);
    setDraftIsLeapMonth(calendar === 'lunar' && (value ? isLeapMonth : maximum.isLeapMonth));
  }, [open]);

  const years = range(1900, maximum.year);
  const months = availableMonths(calendar, draft.year, maximum);
  const selectedMonth = draftIsLeapMonth ? -draft.month : draft.month;
  const naturalMaxDay = dayCount(calendar, draft, draftIsLeapMonth);
  const maxDay = isSameCalendarMonth(draft, draftIsLeapMonth, maximum) ? Math.min(naturalMaxDay, maximum.day) : naturalMaxDay;
  const days = range(1, maxDay);

  const updateYear = (year: number) => {
    const nextMonths = availableMonths(calendar, year, maximum);
    const fallbackMonth = Math.abs(selectedMonth);
    const nextSelectedMonth = nextMonths.includes(selectedMonth) ? selectedMonth : nextMonths.includes(fallbackMonth) ? fallbackMonth : nextMonths.at(-1) ?? 1;
    const next = { ...draft, year, month: Math.abs(nextSelectedMonth) };
    const nextIsLeapMonth = calendar === 'lunar' && nextSelectedMonth < 0;
    const nextMaxDay = isSameCalendarMonth(next, nextIsLeapMonth, maximum) ? maximum.day : dayCount(calendar, next, nextIsLeapMonth);
    next.day = Math.min(next.day, nextMaxDay);
    setDraft(next);
    setDraftIsLeapMonth(nextIsLeapMonth);
  };

  const updateMonth = (month: number) => {
    const next = { ...draft, month: Math.abs(month) };
    const nextIsLeapMonth = calendar === 'lunar' && month < 0;
    const nextMaxDay = isSameCalendarMonth(next, nextIsLeapMonth, maximum) ? maximum.day : dayCount(calendar, next, nextIsLeapMonth);
    next.day = Math.min(next.day, nextMaxDay);
    setDraft(next);
    setDraftIsLeapMonth(nextIsLeapMonth);
  };

  const solarCounterpart = calendar === 'lunar' ? birthdaySolarDate(toBirthday(draft, calendar, draftIsLeapMonth)) : null;
  const desktop = isDesktopShell();

  return <>
    <Pressable accessibilityRole="button" onPress={() => setOpen(true)} style={[styles.field, desktop && styles.desktopField, fieldStyle]}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.fieldValueRow}><Text style={[styles.value, !value && styles.placeholder]}>{value ? formatValue?.(value, calendar, isLeapMonth) ?? formatDate(value, calendar, isLeapMonth) : '请选择日期'}</Text><Text style={styles.fieldAction}>选择</Text></View>
    </Pressable>
    <DraggableBottomSheet desktopSheetStyle={styles.desktopDateSheet} onClose={() => setOpen(false)} open={open} sheetStyle={styles.sheet}>
      {desktop ? (
        <DesktopDatePickerBody
          calendar={calendar}
          draft={draft}
          draftIsLeapMonth={draftIsLeapMonth}
          label={label}
          maxDay={maxDay}
          months={months}
          onCancel={() => setOpen(false)}
          onClear={value && onClear ? () => { onClear(); setOpen(false); } : undefined}
          onConfirm={() => { onChange(draft, calendar === 'lunar' && draftIsLeapMonth); setOpen(false); }}
          onSelectDay={(day) => setDraft((current) => ({ ...current, day }))}
          onSelectMonth={updateMonth}
          onSelectYear={updateYear}
          onToday={() => { setDraft(maximumParts); setDraftIsLeapMonth(maximum.isLeapMonth); }}
          selectedMonth={selectedMonth}
          solarCounterpart={solarCounterpart}
          years={years}
        />
      ) : (
        <>
          <View style={styles.header}><Pressable onPress={() => setOpen(false)} style={styles.headerAction}><Text style={styles.cancel}>取消</Text></Pressable><Text style={styles.title}>{label}</Text><Pressable onPress={() => { onChange(draft, calendar === 'lunar' && draftIsLeapMonth); setOpen(false); }} style={styles.headerAction}><Text style={styles.confirm}>完成</Text></Pressable></View>
          <View style={styles.picker}>
            <View style={[styles.selection, { pointerEvents: 'none' }]} />
            <WheelColumn accessibilityLabel="年份" items={years} selected={draft.year} suffix="年" onSelect={updateYear} />
            <WheelColumn accessibilityLabel="月份" formatItem={calendar === 'lunar' ? formatLunarMonth : undefined} items={months} selected={selectedMonth} suffix={calendar === 'solar' ? '月' : undefined} onSelect={updateMonth} />
            <WheelColumn accessibilityLabel="日期" formatItem={calendar === 'lunar' ? formatLunarDay : undefined} items={days} selected={draft.day} suffix={calendar === 'solar' ? '日' : undefined} onSelect={(day) => setDraft((current) => ({ ...current, day }))} />
          </View>
          {solarCounterpart ? <View style={styles.counterpart}><Text style={styles.counterpartValue}>{solarCounterpart.getFullYear()} 年 {solarCounterpart.getMonth() + 1} 月 {solarCounterpart.getDate()} 日</Text></View> : null}
          <View style={styles.shortcuts}>
            <Pressable onPress={() => { setDraft(maximumParts); setDraftIsLeapMonth(maximum.isLeapMonth); }} style={styles.shortcut}><Text style={styles.shortcutText}>今天</Text></Pressable>
            {value && onClear ? <Pressable onPress={() => { onClear(); setOpen(false); }} style={styles.shortcut}><Text style={styles.clearText}>清除日期</Text></Pressable> : null}
          </View>
        </>
      )}
    </DraggableBottomSheet>
  </>;
}

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

function DesktopDatePickerBody({
  calendar,
  draft,
  draftIsLeapMonth,
  label,
  maxDay,
  months,
  onCancel,
  onClear,
  onConfirm,
  onSelectDay,
  onSelectMonth,
  onSelectYear,
  onToday,
  selectedMonth,
  solarCounterpart,
  years,
}: {
  calendar: BirthdayCalendar;
  draft: DateParts;
  draftIsLeapMonth: boolean;
  label: string;
  maxDay: number;
  months: number[];
  onCancel(): void;
  onClear?: () => void;
  onConfirm(): void;
  onSelectDay(day: number): void;
  onSelectMonth(month: number): void;
  onSelectYear(year: number): void;
  onToday(): void;
  selectedMonth: number;
  solarCounterpart: Date | null;
  years: number[];
}) {
  const [yearOpen, setYearOpen] = useState(false);
  const yearIndex = years.indexOf(draft.year);
  const days = range(1, maxDay);
  const leadingBlanks = calendar === 'solar' ? new Date(draft.year, draft.month - 1, 1).getDay() : 0;
  const solarCells: Array<number | null> = calendar === 'solar' ? [...Array.from({ length: leadingBlanks }, () => null), ...days] : [];

  return (
    <View style={styles.desktopPickerBody}>
      <Text style={styles.desktopPickerTitle}>{label}</Text>
      <View style={styles.desktopNavRow}>
        <View style={styles.desktopStepper}>
          <Pressable accessibilityLabel="上一年" accessibilityRole="button" disabled={yearIndex <= 0} onPress={() => onSelectYear(years[Math.max(0, yearIndex - 1)])} style={[styles.desktopStepButton, yearIndex <= 0 && styles.desktopDisabled]}><Text style={styles.desktopStepText}>‹</Text></Pressable>
          <Pressable accessibilityLabel="选择年份" accessibilityRole="button" onPress={() => setYearOpen((open) => !open)} style={styles.desktopYearTrigger}>
            <Text style={styles.desktopYearText}>{draft.year} 年</Text>
          </Pressable>
          <Pressable accessibilityLabel="下一年" accessibilityRole="button" disabled={yearIndex < 0 || yearIndex >= years.length - 1} onPress={() => onSelectYear(years[Math.min(years.length - 1, yearIndex + 1)])} style={[styles.desktopStepButton, yearIndex >= years.length - 1 && styles.desktopDisabled]}><Text style={styles.desktopStepText}>›</Text></Pressable>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.desktopMonthList}>
          {months.map((month) => {
            const active = month === selectedMonth;
            return (
              <Pressable key={month} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={() => onSelectMonth(month)} style={[styles.desktopMonthChip, active && styles.desktopMonthChipActive]}>
                <Text style={[styles.desktopMonthChipText, active && styles.desktopMonthChipTextActive]}>{calendar === 'lunar' ? formatLunarMonth(month) : `${month}月`}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {yearOpen ? (
        <ScrollView style={styles.desktopYearGridScroll} contentContainerStyle={styles.desktopYearGrid}>
          {years.slice().reverse().map((year) => {
            const active = year === draft.year;
            return (
              <Pressable key={year} accessibilityRole="button" onPress={() => { onSelectYear(year); setYearOpen(false); }} style={[styles.desktopYearOption, active && styles.desktopYearOptionActive]}>
                <Text style={[styles.desktopYearOptionText, active && styles.desktopYearOptionTextActive]}>{year}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : calendar === 'solar' ? (
        <View>
          <View style={styles.desktopWeekRow}>
            {WEEKDAYS.map((day) => <Text key={day} style={styles.desktopWeekday}>{day}</Text>)}
          </View>
          <View style={styles.desktopSolarGrid}>
            {solarCells.map((day, idx) => day === null ? (
              <View key={`blank-${idx}`} style={styles.desktopSolarCell} />
            ) : (
              <Pressable key={day} accessibilityRole="button" accessibilityState={{ selected: day === draft.day }} onPress={() => onSelectDay(day)} style={[styles.desktopSolarCell, day === draft.day && styles.desktopDaySelected]}>
                <Text style={[styles.desktopDayText, day === draft.day && styles.desktopDayTextSelected]}>{day}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : (
        <View style={styles.desktopLunarGrid}>
          {days.map((day) => (
            <Pressable key={day} accessibilityRole="button" accessibilityState={{ selected: day === draft.day }} onPress={() => onSelectDay(day)} style={[styles.desktopLunarCell, day === draft.day && styles.desktopDaySelected]}>
              <Text style={[styles.desktopDayText, day === draft.day && styles.desktopDayTextSelected]}>{formatLunarDay(day)}</Text>
            </Pressable>
          ))}
        </View>
      )}

      {solarCounterpart ? <Text style={styles.desktopCounterpart}>公历 {solarCounterpart.getFullYear()} 年 {solarCounterpart.getMonth() + 1} 月 {solarCounterpart.getDate()} 日{draftIsLeapMonth ? '（闰月）' : ''}</Text> : null}

      <View style={styles.desktopFooter}>
        <View style={styles.desktopFooterLeft}>
          <Pressable accessibilityRole="button" onPress={onToday} style={styles.desktopTextAction}><Text style={styles.desktopTextActionLabel}>今天</Text></Pressable>
          {onClear ? <Pressable accessibilityRole="button" onPress={onClear} style={styles.desktopTextAction}><Text style={styles.clearText}>清除日期</Text></Pressable> : null}
        </View>
        <View style={styles.desktopFooterRight}>
          <Pressable accessibilityRole="button" onPress={onCancel} style={styles.desktopSecondaryBtn}><Text style={styles.desktopSecondaryBtnText}>取消</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={onConfirm} style={styles.desktopPrimaryBtn}><Text style={styles.desktopPrimaryBtnText}>完成</Text></Pressable>
        </View>
      </View>
    </View>
  );
}

export function TimePickerField({ label, hour, minute, onChange }: { label: string; hour: number; minute: number; onChange(hour: number, minute: number): void }) {
  const [open, setOpen] = useState(false);
  const [draftHour, setDraftHour] = useState(hour);
  const [draftMinute, setDraftMinute] = useState(minute);
  const [hourText, setHourText] = useState(pad(hour));
  const [minuteText, setMinuteText] = useState(pad(minute));
  const desktop = isDesktopShell();
  useEffect(() => {
    if (open) {
      setDraftHour(hour);
      setDraftMinute(minute);
      setHourText(pad(hour));
      setMinuteText(pad(minute));
    }
  }, [hour, minute, open]);

  const applyHourInput = (text: string) => {
    const cleaned = text.replace(/\D/g, '').slice(0, 2);
    setHourText(cleaned);
    const parsed = Number.parseInt(cleaned, 10);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 23) setDraftHour(parsed);
  };

  const applyMinuteInput = (text: string) => {
    const cleaned = text.replace(/\D/g, '').slice(0, 2);
    setMinuteText(cleaned);
    const parsed = Number.parseInt(cleaned, 10);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 59) setDraftMinute(parsed);
  };

  return <>
    <Pressable accessibilityRole="button" onPress={() => setOpen(true)} style={[styles.field, desktop && styles.desktopField]}><Text style={styles.label}>{label}</Text><View style={styles.fieldValueRow}><Text style={styles.value}>{pad(hour)}:{pad(minute)}</Text><Text style={styles.fieldAction}>修改</Text></View></Pressable>
    <DraggableBottomSheet desktopSheetStyle={styles.desktopTimeSheet} onClose={() => setOpen(false)} open={open} sheetStyle={styles.sheet}>
      {desktop ? (
        <View style={styles.desktopPickerBody}>
          <Text style={styles.desktopPickerTitle}>{label}</Text>
          <View style={styles.desktopTimeInputs}>
            <TextInput accessibilityLabel="小时" keyboardType="number-pad" maxLength={2} onChangeText={applyHourInput} selectTextOnFocus style={styles.desktopTimeInput} value={hourText} />
            <Text style={styles.desktopTimeColon}>:</Text>
            <TextInput accessibilityLabel="分钟" keyboardType="number-pad" maxLength={2} onChangeText={applyMinuteInput} selectTextOnFocus style={styles.desktopTimeInput} value={minuteText} />
          </View>
          <View style={styles.desktopQuickMinutes}>
            {[0, 15, 30, 45].map((value) => (
              <Pressable key={value} accessibilityRole="button" onPress={() => { setDraftMinute(value); setMinuteText(pad(value)); }} style={[styles.desktopMonthChip, draftMinute === value && styles.desktopMonthChipActive]}>
                <Text style={[styles.desktopMonthChipText, draftMinute === value && styles.desktopMonthChipTextActive]}>:{pad(value)}</Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.desktopHourGrid}>
            {range(0, 23).map((value) => (
              <Pressable key={value} accessibilityRole="button" onPress={() => { setDraftHour(value); setHourText(pad(value)); }} style={[styles.desktopHourCell, draftHour === value && styles.desktopDaySelected]}>
                <Text style={[styles.desktopDayText, draftHour === value && styles.desktopDayTextSelected]}>{pad(value)}</Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.desktopFooter}>
            <View style={styles.desktopFooterLeft} />
            <View style={styles.desktopFooterRight}>
              <Pressable accessibilityRole="button" onPress={() => setOpen(false)} style={styles.desktopSecondaryBtn}><Text style={styles.desktopSecondaryBtnText}>取消</Text></Pressable>
              <Pressable accessibilityRole="button" onPress={() => { onChange(draftHour, draftMinute); setOpen(false); }} style={styles.desktopPrimaryBtn}><Text style={styles.desktopPrimaryBtnText}>完成</Text></Pressable>
            </View>
          </View>
        </View>
      ) : (
        <>
          <View style={styles.header}><Pressable onPress={() => setOpen(false)} style={styles.headerAction}><Text style={styles.cancel}>取消</Text></Pressable><Text style={styles.title}>{label}</Text><Pressable onPress={() => { onChange(draftHour, draftMinute); setOpen(false); }} style={styles.headerAction}><Text style={styles.confirm}>完成</Text></Pressable></View>
          <View style={[styles.picker, styles.timePicker]}>
            <View style={[styles.selection, { pointerEvents: 'none' }]} />
            <WheelColumn accessibilityLabel="小时" items={range(0, 23)} padValue selected={draftHour} suffix="时" onSelect={setDraftHour} />
            <WheelColumn accessibilityLabel="分钟" items={range(0, 59)} padValue selected={draftMinute} suffix="分" onSelect={setDraftMinute} />
          </View>
        </>
      )}
    </DraggableBottomSheet>
  </>;
}

function WheelColumn({ accessibilityLabel, formatItem, items, selected, suffix, padValue = false, onSelect }: { accessibilityLabel: string; formatItem?(value: number): string; items: number[]; selected: number; suffix?: string; padValue?: boolean; onSelect(value: number): void }) {
  const listRef = useRef<FlatList<number>>(null);
  const selectedIndex = Math.max(0, items.indexOf(selected));

  useEffect(() => {
    const frame = requestAnimationFrame(() => listRef.current?.scrollToOffset({ animated: false, offset: selectedIndex * ITEM_HEIGHT }));
    return () => cancelAnimationFrame(frame);
  }, [selectedIndex, items.length]);

  return <FlatList
    ref={listRef}
    accessibilityLabel={accessibilityLabel}
   style={styles.wheel}
    contentContainerStyle={styles.wheelContent}
    data={items}
    decelerationRate="fast"
    getItemLayout={(_, index) => ({ index, length: ITEM_HEIGHT, offset: ITEM_HEIGHT * index })}
    keyExtractor={(item) => String(item)}
    onMomentumScrollEnd={(event) => {
      const index = Math.max(0, Math.min(items.length - 1, Math.round(event.nativeEvent.contentOffset.y / ITEM_HEIGHT)));
      if (items[index] !== selected) onSelect(items[index]);
    }}
    renderItem={({ item }) => <Pressable accessibilityRole="button" onPress={() => onSelect(item)} style={styles.wheelItem}><Text style={[styles.wheelText, item === selected && styles.wheelTextSelected]}>{formatItem ? formatItem(item) : padValue ? pad(item) : item}{suffix ? <Text style={styles.wheelSuffix}> {suffix}</Text> : null}</Text></Pressable>}
    showsVerticalScrollIndicator={false}
    snapToInterval={ITEM_HEIGHT}
  />;
}

function range(start: number, end: number): number[] { return Array.from({ length: end - start + 1 }, (_, index) => start + index); }
function pad(value: number): string { return String(value).padStart(2, '0'); }

function availableMonths(calendar: BirthdayCalendar, year: number, maximum: Birthday): number[] {
  const months = calendar === 'solar' ? range(1, 12) : lunarMonths(year);
  if (year !== maximum.year) return months;
  return months.slice(0, months.indexOf(maximum.isLeapMonth ? -maximum.month : maximum.month) + 1);
}

function lunarMonths(year: number): number[] {
  const leapMonth = lunarLeapMonth(year);
  return range(1, 12).flatMap((month) => month === leapMonth ? [month, -month] : [month]);
}

function dayCount(calendar: BirthdayCalendar, value: DateParts, isLeapMonth: boolean): number {
  return calendar === 'lunar' ? lunarMonthDayCount(value.year, value.month, isLeapMonth) : new Date(value.year, value.month, 0).getDate();
}

function isSameCalendarMonth(value: DateParts, isLeapMonth: boolean, maximum: Birthday): boolean {
  return value.year === maximum.year && value.month === maximum.month && isLeapMonth === maximum.isLeapMonth;
}

function toBirthday(value: DateParts, calendar: BirthdayCalendar, isLeapMonth: boolean): Birthday {
  return { calendar, ...value, isLeapMonth: calendar === 'lunar' && isLeapMonth, reminderEnabled: true, reminderHour: null, reminderMinute: null, reminderMode: calendar };
}

function toDateParts(value: Birthday): DateParts {
  return { year: value.year, month: value.month, day: value.day };
}

function formatDate(value: DateParts, calendar: BirthdayCalendar, isLeapMonth: boolean): string {
  if (calendar === 'solar') return `${value.year} 年 ${value.month} 月 ${value.day} 日`;
  return `${value.year} 年 ${formatLunarMonth(isLeapMonth ? -value.month : value.month)} ${formatLunarDay(value.day)}`;
}

function formatLunarMonth(value: number): string {
  const names = ['正月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '冬月', '腊月'];
  return `${value < 0 ? '闰' : ''}${names[Math.abs(value) - 1]}`;
}

function formatLunarDay(value: number): string {
  const names = ['初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十', '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十', '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十'];
  return names[value - 1];
}

const styles = createThemedStyles(() => ({
  field: { minHeight: 68, marginTop: spacing.lg, paddingHorizontal: spacing.md, justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet }, label: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, letterSpacing: 1 }, fieldValueRow: { marginTop: 7, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, value: { color: colors.ink, fontSize: 15, ...TABULAR_NUMS }, placeholder: { color: colors.inkFaint }, fieldAction: { color: colors.life, fontSize: 11, fontWeight: '700' },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.backdrop }, sheet: { padding: spacing.lg, paddingBottom: spacing.xxl, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, backgroundColor: colors.paper }, handle: { width: 36, height: 4, marginBottom: spacing.sm, alignSelf: 'center', borderRadius: 2, backgroundColor: colors.line }, header: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, headerAction: { width: 56, minHeight: 44, justifyContent: 'center' }, title: { color: colors.ink, fontFamily: typography.display, fontSize: 18 }, cancel: { color: colors.inkSoft, fontSize: 12 }, confirm: { color: colors.life, fontSize: 12, fontWeight: '700', textAlign: 'right' },
  picker: { height: ITEM_HEIGHT * VISIBLE_ITEMS, marginTop: spacing.md, flexDirection: 'row', overflow: 'hidden' }, timePicker: { paddingHorizontal: 44 }, selection: { position: 'absolute', top: ITEM_HEIGHT * 2, right: 0, left: 0, height: ITEM_HEIGHT, borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.line, borderRadius: 10, backgroundColor: colors.sheet }, wheel: { flex: 1 }, wheelContent: { paddingVertical: ITEM_HEIGHT * 2 }, wheelItem: { height: ITEM_HEIGHT, alignItems: 'center', justifyContent: 'center' }, wheelText: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 15, ...TABULAR_NUMS }, wheelTextSelected: { color: colors.ink, fontSize: 17, fontWeight: '700', ...TABULAR_NUMS }, wheelSuffix: { color: colors.inkFaint, fontSize: 11, fontWeight: '400' },
  counterpart: { minHeight: 30, marginTop: spacing.xs, alignItems: 'center', justifyContent: 'center' }, counterpartValue: { color: colors.inkSoft, fontFamily: typography.mono, fontSize: 11, ...TABULAR_NUMS },
  shortcuts: { marginTop: spacing.md, flexDirection: 'row', justifyContent: 'center', gap: spacing.md }, shortcut: { minHeight: 42, paddingHorizontal: spacing.lg, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 21, backgroundColor: colors.sheet }, shortcutText: { color: colors.life, fontSize: 11, fontWeight: '700' }, clearText: { color: colors.danger, fontSize: 12, fontWeight: '600' },
  desktopField: { minHeight: 58, marginTop: spacing.md, borderRadius: 10 },
  desktopDateSheet: { maxWidth: 420, padding: 20 },
  desktopTimeSheet: { maxWidth: 360, padding: 20 },
  desktopPickerBody: { gap: 14 },
  desktopPickerTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 17, fontWeight: '600' },
  desktopNavRow: { gap: 10 },
  desktopStepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  desktopStepButton: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 7, backgroundColor: colors.paper },
  desktopDisabled: { opacity: 0.35 },
  desktopStepText: { color: colors.ink, fontSize: 16, lineHeight: 18 },
  desktopYearTrigger: { minWidth: 88, height: 28, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 7, backgroundColor: colors.paper },
  desktopYearText: { color: colors.ink, fontSize: 13, fontWeight: '600', ...TABULAR_NUMS },
  desktopMonthList: { gap: 4, paddingVertical: 2 },
  desktopMonthChip: { height: 26, paddingHorizontal: 9, alignItems: 'center', justifyContent: 'center', borderRadius: 6, backgroundColor: colors.paper, borderWidth: 1, borderColor: colors.line },
  desktopMonthChipActive: { borderColor: colors.life, backgroundColor: colors.lifeLight },
  desktopMonthChipText: { color: colors.inkSoft, fontSize: 12, fontWeight: '500' },
  desktopMonthChipTextActive: { color: colors.life, fontWeight: '600' },
  desktopYearGridScroll: { maxHeight: 220 },
  desktopYearGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  desktopYearOption: { width: '18.5%', height: 30, alignItems: 'center', justifyContent: 'center', borderRadius: 6, backgroundColor: colors.paper, borderWidth: 1, borderColor: colors.line },
  desktopYearOptionActive: { borderColor: colors.life, backgroundColor: colors.lifeLight },
  desktopYearOptionText: { color: colors.inkSoft, fontSize: 12, ...TABULAR_NUMS },
  desktopYearOptionTextActive: { color: colors.life, fontWeight: '600' },
  desktopWeekRow: { flexDirection: 'row', marginBottom: 4 },
  desktopWeekday: { width: `${100 / 7}%`, color: colors.inkFaint, fontSize: 11, textAlign: 'center', fontWeight: '500' },
  desktopSolarGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  desktopSolarCell: { width: `${100 / 7}%`, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 7 },
  desktopLunarGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  desktopLunarCell: { width: '15.6%', height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 7 },
  desktopDaySelected: { backgroundColor: colors.life },
  desktopDayText: { color: colors.ink, fontSize: 12.5, ...TABULAR_NUMS },
  desktopDayTextSelected: { color: colors.onLife, fontWeight: '600' },
  desktopCounterpart: { color: colors.inkFaint, fontSize: 12, textAlign: 'center', ...TABULAR_NUMS },
  desktopTimeInputs: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  desktopTimeInput: { width: 64, height: 42, borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.paper, color: colors.ink, fontSize: 20, fontWeight: '600', textAlign: 'center', ...TABULAR_NUMS },
  desktopTimeColon: { color: colors.inkFaint, fontSize: 20, fontWeight: '600' },
  desktopQuickMinutes: { flexDirection: 'row', justifyContent: 'center', gap: 6 },
  desktopHourGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  desktopHourCell: { width: '15.6%', height: 30, alignItems: 'center', justifyContent: 'center', borderRadius: 6, backgroundColor: colors.paper },
  desktopFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  desktopFooterLeft: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  desktopFooterRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  desktopTextAction: { paddingHorizontal: 4, paddingVertical: 6 },
  desktopTextActionLabel: { color: colors.life, fontSize: 12, fontWeight: '600' },
  desktopSecondaryBtn: { height: 32, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: colors.sheetSubtle },
  desktopSecondaryBtnText: { color: colors.inkSoft, fontSize: 12, fontWeight: '600' },
  desktopPrimaryBtn: { height: 32, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: colors.life },
  desktopPrimaryBtnText: { color: colors.onLife, fontSize: 12, fontWeight: '600' },
}));
