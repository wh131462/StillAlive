import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import type { RelativePathString } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import type { AndroidSymbol, SFSymbol } from 'expo-symbols';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Animated, FlatList, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { feedback } from '../../shared/feedback';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import type { NameStyleId } from '@still-alive/types';
import { useAppState } from '../../application/state/app-state';
import { useAi } from '../../application/ai/ai-provider';
import { useVoiceModel } from '../../application/voice-input/voice-model-provider';
import { VOICE_MODEL } from '../../infrastructure/voice-input/voice-model-meta';
import { TimePickerField } from '../people/date-time-picker';
import { StyledName } from '../people/styled-name';
import { NAME_STYLE_OPTIONS, THEME_OPTIONS, applyColorTheme, createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { desktopFormStyle } from '../../shared/theme/desktop-layout';
import { DesktopSplitPane } from '../../application/components/desktop-split-pane';
import { ToolPageHeader } from '../../shared/components/tool-page-header';
import { isDesktopShell, requireDesktopBridge } from '../../infrastructure/platform/desktop/desktop-bridge';

type DesktopSettingsCategory = 'general' | 'notifications' | 'ai' | 'data';

const DESKTOP_SETTINGS_CATEGORIES: Array<{ id: DesktopSettingsCategory; label: string; icon: SFSymbol; androidIcon: AndroidSymbol }> = [
  { id: 'general', label: '通用与外观', icon: 'slider.horizontal.3', androidIcon: 'tune' },
  { id: 'notifications', label: '通知与提醒', icon: 'bell', androidIcon: 'notifications' },
  { id: 'ai', label: 'AI 与语音', icon: 'sparkles', androidIcon: 'smart_toy' },
  { id: 'data', label: '数据与关于', icon: 'archivebox', androidIcon: 'inventory_2' },
];

export default function SettingsScreen() {
  const router = useRouter();
  const desktop = isDesktopShell();
  const { notificationPermission, openNotificationSettings, persistentNotificationSupported, preferences, retryBirthdayNotifications, retryMemoryNotifications, setBirthdayNotificationsEnabled, setMemoryNotificationsEnabled, setPersistentNotificationsEnabled, updatePreferences } = useAppState();
  const { enabled: aiEnabled, defaultProvider } = useAi();
  const voiceModel = useVoiceModel();
  const voiceSupported = Platform.OS !== 'web' || desktop;
  const voiceModelMegabytes = voiceModel.bytes ? `${Math.max(1, Math.round(voiceModel.bytes / 1_000_000))} MB` : null;
  const voiceBadge = voiceModel.phase === 'ready' ? '已就绪'
    : voiceModel.phase === 'downloading' ? '下载中'
      : voiceModel.phase === 'missing' ? '未下载'
        : voiceModel.phase === 'error' ? '需检查'
          : voiceModel.phase === 'loading' ? '检查中' : '未就绪';
  const voiceHint = voiceModel.phase === 'ready'
    ? `${VOICE_MODEL.title} · ${voiceModelMegabytes ?? '约 169 MB'} · 仅本机`
    : voiceModel.phase === 'downloading'
      ? `正在下载${voiceModel.progress === null ? '' : ` ${Math.round(voiceModel.progress * 100)}%`}`
      : voiceModel.phase === 'missing' ? `${VOICE_MODEL.title} · 首次使用前下载`
        : voiceModel.phase === 'error' ? (voiceModel.error ?? '模型状态需检查')
          : voiceModel.phase === 'loading' ? '正在检查本地模型' : '仅支持移动端与桌面端';
  const [retryingNotification, setRetryingNotification] = useState<'birthday' | 'memory' | null>(null);
  const [nameStyleTarget, setNameStyleTarget] = useState<'self' | 'friend' | null>(null);
  const [desktopCategory, setDesktopCategory] = useState<DesktopSettingsCategory>('general');
  const [themePreview, setThemePreview] = useState<string | null>(null);
  const themeWash = useRef(new Animated.Value(0)).current;
  const activeTheme = themePreview ?? preferences.appearanceTheme;
  const nameStyleSelection = nameStyleTarget === 'self'
    ? { label: '个人名字', sample: preferences.nickname || preferences.profileName || '我的名字', value: preferences.selfNameStyle }
    : nameStyleTarget === 'friend' ? { label: '朋友名字', sample: '朋友名字', value: preferences.friendNameStyle } : null;

  const savePreference = (changes: Parameters<typeof updatePreferences>[0]) => void updatePreferences(changes).catch((cause: unknown) => feedback.alert('设置失败', errorMessage(cause)));
  const selectTheme = (theme: typeof preferences.appearanceTheme) => {
    if (theme === activeTheme) return;
    const previous = preferences.appearanceTheme;
    setThemePreview(theme);
    applyColorTheme(theme);
    themeWash.setValue(0.5);
    Animated.timing(themeWash, { toValue: 0, duration: 180, useNativeDriver: Platform.OS !== 'web' }).start();
    void updatePreferences({ appearanceTheme: theme }).then(() => {
      setThemePreview(null);
    }).catch((cause: unknown) => {
      setThemePreview(null);
      applyColorTheme(previous);
      feedback.alert('主题切换失败', errorMessage(cause));
    });
  };
  const saveNameStyle = (value: NameStyleId) => {
    if (nameStyleTarget === 'self') savePreference({ selfNameStyle: value });
    if (nameStyleTarget === 'friend') savePreference({ friendNameStyle: value });
  };
  const retryNotification = async (kind: 'birthday' | 'memory') => {
    if (retryingNotification) return;
    try {
      setRetryingNotification(kind);
      await (kind === 'birthday' ? retryBirthdayNotifications() : retryMemoryNotifications());
    } catch (cause) {
      feedback.alert('重试失败', errorMessage(cause));
    } finally {
      setRetryingNotification(null);
    }
  };

  const appearanceGroup = (
    <View style={styles.appearanceGroup}>
      <View style={styles.appearanceSection}>
        <Text style={styles.appearanceTitle}>主题</Text>
        <View style={styles.themeOptions}>
          {THEME_OPTIONS.map((option) => {
            const selected = activeTheme === option.id;
            return <Pressable key={option.id} accessibilityRole="button" accessibilityState={{ selected }} onPress={() => selectTheme(option.id)} style={({ pressed }) => [styles.themeOption, selected && styles.themeOptionSelected, pressed && styles.pressed]}>
              <View style={[styles.themePreview, { backgroundColor: option.colors.paper }]}><View style={[styles.themePreviewSheet, { backgroundColor: option.colors.sheet }]}><View style={[styles.themePreviewAccent, { backgroundColor: option.colors.life }]} /></View></View>
              <View style={styles.themeOptionMeta}><Text style={[styles.themeLabel, selected && styles.themeLabelSelected]}>{option.label}</Text>{selected ? <View style={styles.selectionMark}><SymbolView name={{ android: 'check', ios: 'checkmark', web: 'check' }} size={11} tintColor={colors.onLife} type="hierarchical" /></View> : null}</View>
            </Pressable>;
          })}
        </View>
      </View>
      <View style={styles.separator} />
      <NameStylePreview label="个人名字" onPress={() => setNameStyleTarget('self')} sample={preferences.nickname || preferences.profileName || '我的名字'} value={preferences.selfNameStyle} />
      <View style={styles.separator} />
      <NameStylePreview label="朋友名字" onPress={() => setNameStyleTarget('friend')} sample="朋友名字" value={preferences.friendNameStyle} />
      {desktop ? null : <>
        <View style={styles.separator} />
        <SwitchRow checked={preferences.hapticsEnabled} label="轻触觉" onPress={() => savePreference({ hapticsEnabled: !preferences.hapticsEnabled })} />
      </>}
    </View>
  );

  const contentGroup = (
    <View style={styles.group}>
      <SwitchRow checked={preferences.globalMemoryEnabled} hint="那年今日与人物回忆" label="空间回忆" onPress={() => savePreference({ globalMemoryEnabled: !preferences.globalMemoryEnabled })} />
      <View style={styles.separator} />
      <Entry icon="tag" androidIcon="label" label="标签管理" onPress={() => router.push('/tag-management')} />
    </View>
  );

  const aiGroup = (
    <View style={styles.group}>
      <Entry
        icon="sparkles"
        androidIcon="smart_toy"
        badge={{ label: aiEnabled ? '已启用' : '未启用', active: aiEnabled }}
        hint={aiEnabled ? (defaultProvider ? defaultProvider.label : '尚未配置服务商') : '可接入自定义 Key'}
        label="AI 设置"
        onPress={() => router.push('/ai-settings' as RelativePathString)}
      />
    </View>
  );

  const voiceGroup = voiceSupported ? (
    <View style={styles.group}>
      <Entry
        icon="mic"
        androidIcon="mic"
        badge={{ label: voiceBadge, active: voiceModel.phase === 'ready' }}
        hint={voiceHint}
        label="语音转文字"
        onPress={() => router.push('/voice-settings' as RelativePathString)}
      />
    </View>
  ) : null;

  const notificationsSection = (
    <>
      <View style={styles.group}>
        {persistentNotificationSupported ? <>
          <SwitchRow checked={preferences.persistentNotificationEnabled} hint="打卡状态与快捷入口" label="常驻快捷栏" onPress={() => void setPersistentNotificationsEnabled(!preferences.persistentNotificationEnabled).catch((cause: unknown) => feedback.alert('快捷栏设置失败', errorMessage(cause)))} />
          <View style={styles.separator} />
        </> : null}
        <SwitchRow checked={preferences.birthdayNotificationsEnabled} hint="提前 3 天与当天提醒" label="人物生日提醒" onPress={() => void setBirthdayNotificationsEnabled(!preferences.birthdayNotificationsEnabled).catch((cause: unknown) => feedback.alert('提醒设置失败', errorMessage(cause)))} />
        <View style={styles.separator} />
        <SwitchRow checked={preferences.memoryNotificationsEnabled} hint="默认 20:00，提醒间隔至少 7 天" label="回忆通知" onPress={() => void setMemoryNotificationsEnabled(!preferences.memoryNotificationsEnabled).catch((cause: unknown) => feedback.alert('提醒设置失败', errorMessage(cause)))} />
      </View>
      {preferences.birthdayNotificationsEnabled ? <TimePickerField hour={preferences.birthdayReminderHour} label="通用生日提醒时间" minute={preferences.birthdayReminderMinute} onChange={(hour, minute) => savePreference({ birthdayReminderHour: hour, birthdayReminderMinute: minute })} /> : null}
      <View style={styles.notificationPermission}>
        <Text style={styles.notificationPermissionLabel}>系统通知权限</Text>
        <Text style={[styles.notificationPermissionValue, notificationPermission === 'granted' && styles.notificationPermissionGranted, notificationPermission === 'denied' && styles.notificationPermissionDenied]}>{notificationPermission === 'granted' ? '已允许' : notificationPermission === 'denied' ? '未允许' : '尚未询问'}</Text>
      </View>
      {notificationPermission === 'denied' ? <Pressable onPress={() => void openNotificationSettings()} style={styles.inlineButton}><Text style={styles.inlineButtonText}>打开系统通知设置</Text></Pressable> : null}
      {preferences.birthdayNotificationError ? <><Pressable disabled={Boolean(retryingNotification)} onPress={() => void retryNotification('birthday')} style={[styles.inlineButton, retryingNotification && styles.disabled]}><Text style={styles.inlineButtonText}>{retryingNotification === 'birthday' ? '重试中…' : '重试通知调度'}</Text></Pressable><Text style={styles.error}>{preferences.birthdayNotificationError}</Text></> : null}
      {preferences.memoryNotificationError ? <><Pressable disabled={Boolean(retryingNotification)} onPress={() => void retryNotification('memory')} style={[styles.inlineButton, retryingNotification && styles.disabled]}><Text style={styles.inlineButtonText}>{retryingNotification === 'memory' ? '重试中…' : '重试回忆通知'}</Text></Pressable><Text style={styles.error}>{preferences.memoryNotificationError}</Text></> : null}
    </>
  );

  const dataGroup = (
    <View style={styles.group}>
      <Entry icon="archivebox" androidIcon="inventory_2" label="数据管理" onPress={() => router.push('/backup')} />
    </View>
  );

  const aboutGroup = (
    <View style={styles.group}>
      <Entry icon="info.circle" androidIcon="info" label="关于仍在" onPress={() => router.push('/about' as RelativePathString)} />
    </View>
  );

  if (desktop) {
    return <SafeAreaView style={styles.safeArea}>
      <ToolPageHeader onBack={() => router.back()} title="设置" />
      <DesktopSplitPane
        defaultWidth={220}
        maxWidth={340}
        minMainWidth={380}
        minWidth={172}
        storageKey="settings"
        sidebar={
          <View style={styles.desktopRail}>
            {DESKTOP_SETTINGS_CATEGORIES.map((category) => {
              const selected = desktopCategory === category.id;
              return (
                <Pressable
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  key={category.id}
                  onPress={() => setDesktopCategory(category.id)}
                  style={({ pressed }) => [styles.desktopRailItem, selected && styles.desktopRailItemActive, pressed && styles.pressed]}
                >
                  <SymbolView
                    name={{ android: category.androidIcon, ios: category.icon, web: category.androidIcon }}
                    size={16}
                    style={{ pointerEvents: 'none' }}
                    tintColor={selected ? colors.life : colors.inkFaint}
                    type="hierarchical"
                  />
                  <Text numberOfLines={1} style={[styles.desktopRailLabel, selected && styles.desktopRailLabelActive]}>{category.label}</Text>
                </Pressable>
              );
            })}
          </View>
        }
      >
        <ScrollView contentContainerStyle={styles.desktopContent} showsVerticalScrollIndicator={false}>
          {desktopCategory === 'general' ? (
            <>
              <Text style={[styles.desktopSectionTitle, styles.desktopSectionTitleFirst]}>外观</Text>
              {appearanceGroup}
              <Text style={styles.desktopSectionTitle}>内容</Text>
              {contentGroup}
              <Text style={styles.desktopSectionTitle}>桌面端</Text>
              <View style={styles.group}>
                <DesktopLoginItemSetting />
              </View>
            </>
          ) : null}
          {desktopCategory === 'notifications' ? (
            <>
              <Text style={[styles.desktopSectionTitle, styles.desktopSectionTitleFirst]}>通知与提醒</Text>
              {notificationsSection}
            </>
          ) : null}
          {desktopCategory === 'ai' ? (
            <>
              <Text style={[styles.desktopSectionTitle, styles.desktopSectionTitleFirst]}>AI</Text>
              {aiGroup}
              {voiceGroup ? (
                <>
                  <Text style={styles.desktopSectionTitle}>语音转文字</Text>
                  {voiceGroup}
                </>
              ) : null}
            </>
          ) : null}
          {desktopCategory === 'data' ? (
            <>
              <Text style={[styles.desktopSectionTitle, styles.desktopSectionTitleFirst]}>数据</Text>
              {dataGroup}
              <Text style={styles.desktopSectionTitle}>关于</Text>
              {aboutGroup}
            </>
          ) : null}
        </ScrollView>
      </DesktopSplitPane>
      {nameStyleSelection ? <NameStyleCarouselModal desktop name={nameStyleSelection.label} onChange={saveNameStyle} onClose={() => setNameStyleTarget(null)} sample={nameStyleSelection.sample} value={nameStyleSelection.value} /> : null}
      <Animated.View style={[[StyleSheet.absoluteFill, { backgroundColor: colors.paper, opacity: themeWash }], { pointerEvents: 'none' }]} />
    </SafeAreaView>;
  }

  return <SafeAreaView style={styles.safeArea}>
    <ToolPageHeader onBack={() => router.back()} title="设置" />
    <ScrollView contentContainerStyle={[styles.content, desktop && desktopFormStyle]} showsVerticalScrollIndicator={false}>
      <Text style={styles.eyebrow}>APPEARANCE</Text>
      {appearanceGroup}

      <Text style={styles.eyebrow}>CONTENT</Text>
      {contentGroup}

      <Text style={styles.eyebrow}>AI</Text>
      {aiGroup}

      {voiceGroup ? <>
        <Text style={styles.eyebrow}>VOICE</Text>
        {voiceGroup}
      </> : null}

      <Text style={styles.eyebrow}>NOTIFICATIONS</Text>
      {notificationsSection}

      <Text style={styles.eyebrow}>PERMISSIONS</Text>
      <View style={styles.group}>
        <Entry icon="lock.shield" androidIcon="shield" label="系统权限" onPress={() => router.push('/permissions' as RelativePathString)} />
      </View>

      <Text style={styles.eyebrow}>DATA</Text>
      {dataGroup}

      <Text style={styles.eyebrow}>ABOUT</Text>
      {aboutGroup}
    </ScrollView>
    {nameStyleSelection ? <NameStyleCarouselModal desktop={desktop} name={nameStyleSelection.label} onChange={saveNameStyle} onClose={() => setNameStyleTarget(null)} sample={nameStyleSelection.sample} value={nameStyleSelection.value} /> : null}
    <Animated.View style={[[StyleSheet.absoluteFill, { backgroundColor: colors.paper, opacity: themeWash }], { pointerEvents: 'none' }]} />
  </SafeAreaView>;
}

function Entry({ icon, androidIcon, label, hint, badge, onPress }: { icon: SFSymbol; androidIcon: AndroidSymbol; label: string; hint?: string; badge?: { label: string; active?: boolean }; onPress(): void }) {
  return <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.entry, !hint && styles.entryCompact, pressed && styles.pressed]}><View style={styles.entryIcon}><SymbolView name={{ android: androidIcon, ios: icon, web: androidIcon }} size={21} tintColor={colors.life} type="hierarchical" /></View><View style={styles.entryCopy}><Text style={styles.entryTitle}>{label}</Text>{hint ? <Text numberOfLines={1} style={styles.entryHint}>{hint}</Text> : null}</View>{badge ? <View style={[styles.entryBadge, badge.active && styles.entryBadgeActive]}><Text style={[styles.entryBadgeText, badge.active && styles.entryBadgeTextActive]}>{badge.label}</Text></View> : null}<SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} size={18} tintColor={colors.inkFaint} type="hierarchical" /></Pressable>;
}

function SwitchRow({ checked, label, hint, onPress }: { checked: boolean; label: string; hint?: string; onPress(): void }) {
  return <Pressable accessibilityLabel={label} accessibilityRole="switch" accessibilityState={{ checked }} onPress={onPress} style={[styles.switchRow, !hint && styles.switchRowCompact]}><View style={styles.entryCopy}><Text style={styles.entryTitle}>{label}</Text>{hint ? <Text style={styles.entryHint}>{hint}</Text> : null}</View><View style={[styles.switchTrack, checked && styles.switchTrackOn]}><View style={[styles.switchThumb, checked && styles.switchThumbOn]} /></View></Pressable>;
}

function NameStylePreview({ label, onPress, sample, value }: { label: string; onPress(): void; sample: string; value: NameStyleId }) {
  const option = NAME_STYLE_OPTIONS.find((item) => item.id === value) ?? NAME_STYLE_OPTIONS[0];
  return <View style={styles.nameStylePreviewRow}>
    <View style={styles.nameStylePreviewCopy}><Text style={styles.nameStylePreviewLabel}>{label}</Text><StyledName numberOfLines={1} style={styles.nameStylePreviewValue} value={sample} variant={value} /><Text style={styles.nameStylePreviewMeta}>{option.label}</Text></View>
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.nameStyleAction, pressed && styles.pressed]}><Text style={styles.nameStyleActionText}>选择样式</Text><SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} size={16} tintColor={colors.life} type="hierarchical" /></Pressable>
  </View>;
}

function NameStyleCarouselModal({ desktop, name, onChange, onClose, sample, value }: { desktop: boolean; name: string; onChange(value: NameStyleId): void; onClose(): void; sample: string; value: NameStyleId }) {
  useEffect(() => {
    if (!desktop || typeof window === 'undefined') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [desktop, onClose]);
  return <Modal animationType="fade" onRequestClose={onClose} transparent visible>
    <View style={styles.nameStyleModalBackdrop}>
      <Pressable accessibilityLabel="关闭主题设置" onPress={onClose} style={StyleSheet.absoluteFill} />
      <View accessibilityViewIsModal style={[styles.nameStyleModalCard, desktop && styles.nameStyleModalCardDesktop]}>
        <View style={styles.nameStyleModalHeader}>
          <View style={styles.nameStyleModalCopy}>{desktop ? null : <Text style={styles.sheetEyebrow}>NAME STYLE</Text>}<Text style={styles.sheetTitle}>{name}</Text></View>
          <Pressable accessibilityLabel="关闭主题设置" accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.nameStyleClose, pressed && styles.pressed]}><SymbolView name={{ android: 'close', ios: 'xmark', web: 'close' }} size={18} tintColor={colors.inkSoft} type="hierarchical" /></Pressable>
        </View>
        <View style={styles.nameStyleSample}><Text style={styles.nameStyleSampleLabel}>当前预览</Text><StyledName style={styles.nameStyleSampleValue} value={sample} variant={value} /></View>
        {desktop ? <NameStyleGrid onChange={onChange} sample={sample} value={value} /> : <NameStyleCarousel onChange={onChange} sample={sample} value={value} />}
        <Pressable accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.nameStyleDone, desktop && styles.nameStyleDoneDesktop, pressed && styles.pressed]}><Text style={styles.nameStyleDoneText}>完成</Text></Pressable>
      </View>
    </View>
  </Modal>;
}

function NameStyleGrid({ onChange, sample, value }: { onChange(value: NameStyleId): void; sample: string; value: NameStyleId }) {
  return <View style={styles.nameStyleGrid}>
    {NAME_STYLE_OPTIONS.map((option) => {
      const selected = option.id === value;
      return <Pressable
        accessibilityLabel={`${option.label}名字样式`}
        accessibilityRole="button"
        accessibilityState={{ selected }}
        key={option.id}
        onPress={() => onChange(option.id)}
       style={({ pressed }) => [styles.nameStyleGridItem, selected && styles.nameStyleGridItemSelected, pressed && styles.pressed]}
      >
        <StyledName numberOfLines={1} style={styles.nameStyleGridValue} value={sample} variant={option.id} />
        <Text style={[styles.nameStyleGridLabel, selected && styles.nameStyleGridLabelSelected]}>{option.label}</Text>
      </Pressable>;
    })}
  </View>;
}

function NameStyleCarousel({ onChange, sample, value }: { onChange(value: NameStyleId): void; sample: string; value: NameStyleId }) {
  const { width } = useWindowDimensions();
  // 与弹窗卡片宽度保持一致：卡片最大 420，两侧是 backdrop 的 spacing.lg。
  const pageWidth = Math.max(240, Math.min(width - spacing.lg * 2, 420));
  const initialIndex = Math.max(0, NAME_STYLE_OPTIONS.findIndex((option) => option.id === value));
  const [currentIndex, setCurrentIndex] = useState(initialIndex);

  return <View style={styles.nameStyleCarousel}>
    <FlatList
      data={NAME_STYLE_OPTIONS}
      getItemLayout={(_data, index) => ({ index, length: pageWidth, offset: pageWidth * index })}
      horizontal
      initialScrollIndex={initialIndex}
      keyExtractor={(option) => option.id}
      onMomentumScrollEnd={(event) => {
        const nextIndex = Math.max(0, Math.min(NAME_STYLE_OPTIONS.length - 1, Math.round(event.nativeEvent.contentOffset.x / pageWidth)));
        setCurrentIndex(nextIndex);
        const nextOption = NAME_STYLE_OPTIONS[nextIndex];
        if (nextOption.id !== value) onChange(nextOption.id);
      }}
      pagingEnabled
      renderItem={({ item }) => <View style={[styles.nameStyleCarouselPage, { width: pageWidth }]}><View style={styles.nameStyleCarouselCard}><StyledName style={styles.nameStyleCarouselValue} value={sample} variant={item.id} /><Text style={styles.nameStyleCarouselLabel}>{item.label}</Text></View></View>}
      showsHorizontalScrollIndicator={false}
     style={styles.nameStyleCarouselList}
    />
    <View accessibilityLabel={`${currentIndex + 1} / ${NAME_STYLE_OPTIONS.length}`} accessibilityRole="adjustable" style={styles.nameStyleDots}>{NAME_STYLE_OPTIONS.map((option, index) => <View key={option.id} style={[styles.nameStyleDot, index === currentIndex && styles.nameStyleDotActive]} />)}</View>
  </View>;
}

function errorMessage(cause: unknown) { return cause instanceof Error ? cause.message : '请稍后重试。'; }

const styles = createThemedStyles(() => ({
  safeArea: { flex: 1, backgroundColor: colors.paper },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl }, eyebrow: { marginTop: spacing.xl, marginBottom: spacing.sm, color: colors.life, fontFamily: typography.mono, fontSize: typography.size.meta, letterSpacing: 1.3 },
  appearanceGroup: { overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet }, appearanceSection: { padding: spacing.md }, appearanceTitle: { color: colors.ink, fontSize: 13, fontWeight: '700' }, themeOptions: { marginTop: spacing.md, flexDirection: 'row', gap: spacing.sm }, themeOption: { flex: 1, minWidth: 0, minHeight: 112, padding: spacing.sm, borderWidth: 1, borderColor: colors.line, borderRadius: 12 }, themeOptionSelected: { borderColor: colors.life, backgroundColor: colors.lifeLight }, themePreview: { height: 56, padding: 6, justifyContent: 'flex-end', overflow: 'hidden', borderRadius: 8 }, themePreviewSheet: { height: 29, padding: 5, justifyContent: 'flex-end', borderRadius: 6 }, themePreviewAccent: { width: '58%', height: 5, borderRadius: 3 }, themeOptionMeta: { minHeight: 22, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, themeLabel: { flex: 1, marginTop: 5, color: colors.inkSoft, fontSize: 12, fontWeight: '600' }, themeLabelSelected: { color: colors.life }, selectionMark: { width: 18, height: 18, alignItems: 'center', justifyContent: 'center', borderRadius: 9, backgroundColor: colors.life },
  nameStylePreviewRow: { minHeight: 82, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center' }, nameStylePreviewCopy: { minWidth: 0, flex: 1 }, nameStylePreviewLabel: { color: colors.inkSoft, fontSize: 12, fontWeight: '700' }, nameStylePreviewValue: { maxWidth: '100%', marginTop: 6, paddingBottom: 3, fontSize: 17, lineHeight: 28 }, nameStylePreviewMeta: { marginTop: 4, color: colors.inkFaint, fontSize: typography.size.meta }, nameStyleAction: { minHeight: 36, marginLeft: spacing.sm, paddingHorizontal: spacing.sm, flexDirection: 'row', gap: 3, alignItems: 'center', justifyContent: 'center', borderRadius: 18, backgroundColor: colors.lifeLight }, nameStyleActionText: { color: colors.life, fontSize: typography.size.meta, fontWeight: '800' }, nameStyleModalBackdrop: { flex: 1, padding: spacing.lg, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.backdrop }, nameStyleModalCard: { width: '100%', maxWidth: 420, overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: 16, backgroundColor: colors.sheet }, nameStyleModalHeader: { minHeight: 68, paddingHorizontal: spacing.lg, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, nameStyleModalCopy: { minWidth: 0, flex: 1 }, sheetEyebrow: { color: colors.life, fontFamily: typography.mono, fontSize: typography.size.meta, letterSpacing: 1.2 }, sheetTitle: { marginTop: 3, color: colors.ink, fontFamily: typography.display, fontSize: 21 }, nameStyleClose: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 18, backgroundColor: colors.lifeLight }, nameStyleSample: { minHeight: 72, marginHorizontal: spacing.lg, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.paper }, nameStyleSampleLabel: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: typography.size.meta }, nameStyleSampleValue: { maxWidth: '68%', fontSize: 18, textAlign: 'right' }, nameStyleCarousel: { minHeight: 148, marginTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.paper }, nameStyleCarouselList: { width: '100%', minHeight: 126 }, nameStyleCarouselPage: { minHeight: 126, padding: spacing.md, alignItems: 'center', justifyContent: 'center' }, nameStyleCarouselCard: { width: '100%', minHeight: 98, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 12, backgroundColor: colors.lifeLight }, nameStyleCarouselValue: { maxWidth: '90%', fontSize: 22, textAlign: 'center' }, nameStyleCarouselLabel: { marginTop: 7, color: colors.life, fontSize: typography.size.body, fontWeight: '800' }, nameStyleDots: { minHeight: 18, flexDirection: 'row', gap: spacing.xs, alignItems: 'center', justifyContent: 'center' }, nameStyleDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: colors.line }, nameStyleDotActive: { width: 16, backgroundColor: colors.life }, nameStyleDone: { minHeight: 44, margin: spacing.lg, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.life }, nameStyleDoneText: { color: colors.onLife, fontSize: typography.size.caption, fontWeight: '800' },
  group: { overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet }, separator: { height: StyleSheet.hairlineWidth, marginLeft: spacing.md, backgroundColor: colors.line }, entry: { minHeight: 68, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center' }, entryCompact: { minHeight: 60 }, entryIcon: { width: 38, height: 38, marginRight: spacing.md, alignItems: 'center', justifyContent: 'center', borderRadius: 19, backgroundColor: colors.lifeLight }, entryCopy: { flex: 1 }, entryTitle: { color: colors.ink, fontSize: 13.5, fontWeight: '600' }, entryHint: { marginTop: 4, color: colors.inkFaint, fontSize: 11, lineHeight: 16, ...TABULAR_NUMS }, entryBadge: { marginRight: spacing.xs, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, backgroundColor: colors.sheetSubtle }, entryBadgeActive: { backgroundColor: colors.lifeLight }, entryBadgeText: { color: colors.inkFaint, fontSize: 11, fontWeight: '600' }, entryBadgeTextActive: { color: colors.life },
  switchRow: { minHeight: 72, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center' }, switchRowCompact: { minHeight: 58 }, switchTrack: { width: 44, height: 26, marginLeft: spacing.md, padding: 2, borderRadius: 13, backgroundColor: colors.line }, switchTrackOn: { backgroundColor: colors.life }, switchThumb: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.sheet }, switchThumbOn: { alignSelf: 'flex-end' },
  inlineButton: { minHeight: 44, marginTop: spacing.sm, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet }, inlineButtonText: { color: colors.life, fontSize: typography.size.caption, fontWeight: '700' }, error: { marginTop: spacing.sm, color: colors.danger, fontSize: typography.size.meta, lineHeight: 17 },
  notificationPermission: { minHeight: 46, marginTop: spacing.sm, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet }, notificationPermissionLabel: { color: colors.inkSoft, fontSize: 12, fontWeight: '600' }, notificationPermissionValue: { color: colors.inkFaint, fontSize: typography.size.meta, fontWeight: '700' }, notificationPermissionGranted: { color: colors.life }, notificationPermissionDenied: { color: colors.danger },
  nameStyleModalCardDesktop: { maxWidth: 560, borderRadius: 12 },
  desktopRail: { width: '100%', flex: 1, padding: spacing.sm, gap: 2, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: colors.line, backgroundColor: colors.sheetSubtle },
  desktopRailItem: { minHeight: 36, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 9, borderRadius: 8 },
  desktopRailItemActive: { backgroundColor: colors.lifeLight },
  desktopRailLabel: { flex: 1, minWidth: 0, color: colors.inkSoft, fontSize: 13, fontWeight: '500' },
  desktopRailLabelActive: { color: colors.lifeDeep, fontWeight: '700' },
  desktopContent: { width: '100%', maxWidth: 720, paddingHorizontal: 28, paddingVertical: 20 },
  desktopSectionTitle: { marginTop: spacing.xl, marginBottom: spacing.sm, color: colors.inkSoft, fontSize: 13, fontWeight: '700' },
  desktopSectionTitleFirst: { marginTop: 0 },
  nameStyleGrid: { marginTop: spacing.md, padding: spacing.md, flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.paper },
  nameStyleGridItem: { width: '31.5%', minHeight: 86, paddingHorizontal: spacing.xs, paddingVertical: spacing.sm, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 10, backgroundColor: colors.sheet },
  nameStyleGridItemSelected: { borderColor: colors.life, backgroundColor: colors.lifeLight },
  nameStyleGridValue: { maxWidth: '100%', fontSize: 18, lineHeight: 26, textAlign: 'center' },
  nameStyleGridLabel: { marginTop: 5, color: colors.inkSoft, fontSize: typography.size.meta, fontWeight: '700' },
  nameStyleGridLabelSelected: { color: colors.life },
  nameStyleDoneDesktop: { alignSelf: 'flex-end', minHeight: 32, paddingHorizontal: 22, borderRadius: 8 },
  disabled: { opacity: 0.55 },
  pressed: { opacity: 0.7 },
}));

function DesktopLoginItemSetting() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  useEffect(() => {
    let active = true;
    void requireDesktopBridge().system.getLoginItemEnabled().then((value) => {
      if (active) setEnabled(value);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  if (enabled === null) return null;
  return <SwitchRow checked={enabled} label="登录时启动" hint="登录系统后自动打开仍在" onPress={() => {
    void requireDesktopBridge().system.setLoginItemEnabled(!enabled).then(setEnabled).catch((cause: unknown) => feedback.alert('登录时启动设置失败', errorMessage(cause)));
  }} />;
}
