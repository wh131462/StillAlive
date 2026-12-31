import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import type { RelativePathString } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { SymbolView } from 'expo-symbols';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';
import { desktopFormStyle } from '../../shared/theme/desktop-layout';
import { DesktopSplitPane } from '../../application/components/desktop-split-pane';
import { feedback } from '../../shared/feedback';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import { AppKeyboardAvoidingView } from '../../shared/components/app-keyboard-avoiding-view';
import { copyPasswordToClipboard } from './password-vault-clipboard';
import { usePasswordVaultState } from './password-vault-state';
import { avatarTone, createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { ToolPageHeader, ToolPageHeaderAction } from '../../shared/components/tool-page-header';

export default function PasswordVaultScreen() {
  const router = useRouter();
  const desktop = isDesktopShell();
  const vault = usePasswordVaultState();
  const confirmInputRef = useRef<TextInput>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [masterPassword, setMasterPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState<'create' | 'unlock' | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [copiedField, setCopiedField] = useState<'username' | 'password' | 'url' | null>(null);
  const creating = !vault.hasVault;
  const normalizedSearchQuery = normalizeSearchText(searchQuery);
  const searching = normalizedSearchQuery.length > 0;
  const entries = useMemo(() => {
    const sorted = [...vault.entries].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    if (!normalizedSearchQuery) return sorted;
    const terms = normalizedSearchQuery.split(' ');
    return sorted.filter((entry) => {
      const fields = [entry.name, entry.username, entry.url].map(normalizeSearchText);
      return terms.every((term) => fields.some((field) => fuzzyMatch(field, term)));
    });
  }, [normalizedSearchQuery, vault.entries]);
  const selectedEntry = useMemo(() => {
    if (!desktop || !entries.length) return null;
    return entries.find((item) => item.id === selectedEntryId) ?? entries[0];
  }, [desktop, entries, selectedEntryId]);

  useEffect(() => {
    if (vault.phase === 'unlocked') return;
    setSearchQuery('');
    setSearchFocused(false);
    setSelectedEntryId(null);
    setPasswordVisible(false);
    setCopiedField(null);
  }, [vault.phase]);

  useEffect(() => {
    setPasswordVisible(false);
    setCopiedField(null);
  }, [selectedEntry?.id]);

  useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
  }, []);

  const copyField = async (field: 'username' | 'password' | 'url', value: string) => {
    if (!value) return;
    try {
      if (field === 'password') await copyPasswordToClipboard(value);
      else await Clipboard.setStringAsync(value);
      setCopiedField(field);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => { setCopiedField(null); copyTimerRef.current = null; }, 2_000);
    } catch (cause: unknown) {
      feedback.alert('复制失败', errorMessage(cause));
    }
  };

  const confirmDeleteEntry = (entryId: string) => {
    feedback.alert('删除这条密码记录？', '删除后无法恢复。', [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => void vault.deleteEntry(entryId).then(() => {
          if (selectedEntryId === entryId) setSelectedEntryId(null);
        }).catch((cause: unknown) => feedback.alert('删除失败', errorMessage(cause))),
      },
    ]);
  };

  const run = async (operation: 'create' | 'unlock', action: () => Promise<void>) => {
    try { Keyboard.dismiss(); setBusy(operation); await action(); setMasterPassword(''); setConfirmation(''); }
    catch (cause: unknown) { feedback.alert('无法继续', errorMessage(cause)); }
    finally { setBusy(null); }
  };

  if (vault.phase === 'loading') return <SafeAreaView style={styles.safeArea}><View style={styles.loading}><Text style={styles.loadingMark}>仍在</Text><Text style={styles.loadingText}>正在确认密码本状态…</Text></View></SafeAreaView>;

  if (vault.phase === 'unlocked') {
    const headerRight = <><ToolPageHeaderAction accessibilityLabel="立即锁定密码本" onPress={vault.lock}><SymbolView name={{ android: 'lock', ios: 'lock', web: 'lock' }} size={20} tintColor={colors.inkSoft} type="hierarchical" /></ToolPageHeaderAction><ToolPageHeaderAction accessibilityLabel="密码本安全设置" onPress={() => router.push('/vault/settings')}><SymbolView name={{ android: 'shield', ios: 'checkmark.shield', web: 'shield' }} size={20} tintColor={colors.life} type="hierarchical" /></ToolPageHeaderAction></>;

    if (desktop) {
      return <SafeAreaView style={styles.safeArea}>
        <ToolPageHeader onBack={() => router.back()} right={headerRight} title="我的密码本" />
        <DesktopSplitPane
          defaultWidth={300}
          maxWidth={480}
          minWidth={220}
          storageKey="vault"
          sidebar={
            <View style={styles.desktopSidebar}>
              <View style={styles.desktopSidebarTop}>
                <View accessibilityRole="search" style={styles.desktopSearchField}>
                  <SymbolView name={{ android: 'search', ios: 'magnifyingglass', web: 'search' }} style={{ pointerEvents: 'none' }} size={15} tintColor={searchFocused ? colors.life : colors.inkFaint} type="hierarchical" />
                  <TextInput accessibilityLabel="搜索密码名称、账号或网址" autoCapitalize="none" autoCorrect={false} importantForAutofill="no" maxLength={256} onBlur={() => setSearchFocused(false)} onChangeText={setSearchQuery} onFocus={() => setSearchFocused(true)} placeholder="搜索名称、账号或网址" placeholderTextColor={colors.inkFaint} returnKeyType="search" style={styles.desktopSearchInput} textContentType="none" value={searchQuery} />
                  {searchQuery ? <Pressable accessibilityLabel="清除密码本搜索" accessibilityRole="button" hitSlop={8} onPress={() => setSearchQuery('')} style={styles.desktopClearButton}><SymbolView name={{ android: 'close', ios: 'xmark.circle.fill', web: 'close' }} style={{ pointerEvents: 'none' }} size={15} tintColor={colors.inkFaint} type="hierarchical" /></Pressable> : null}
                </View>
                <Pressable accessibilityLabel="新建密码记录" accessibilityRole="button" onPress={() => router.push('/vault/entry')} style={({ pressed }) => [styles.desktopAddButton, pressed && styles.pressed]}>
                  <SymbolView name={{ android: 'add', ios: 'plus', web: 'add' }} size={18} tintColor={colors.onLife} type="hierarchical" />
                </Pressable>
              </View>
              <Text accessibilityLiveRegion="polite" style={styles.desktopCount}>{searching ? `${entries.length} 条匹配结果` : entries.length ? `${entries.length} 条密码记录` : '尚无密码记录'}</Text>
              <ScrollView contentContainerStyle={styles.desktopListContent} showsVerticalScrollIndicator={false}>
                {entries.length ? entries.map((entry) => {
                  const active = selectedEntry?.id === entry.id;
                  const tone = avatarTone(entry.name);
                  return (
                    <Pressable
                      key={entry.id}
                      accessibilityLabel={`查看密码记录：${entry.name}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => setSelectedEntryId(entry.id)}
                      style={({ pressed }) => [styles.desktopEntryRow, active && styles.desktopEntryRowActive, pressed && styles.pressed]}
                    >
                      <View style={[styles.desktopMonogram, { backgroundColor: tone.backgroundColor }]}>
                        <Text style={[styles.desktopMonogramText, { color: tone.color }]}>{entry.name.slice(0, 1).toUpperCase()}</Text>
                      </View>
                      <View style={styles.desktopEntryCopy}>
                        <Text numberOfLines={1} style={[styles.desktopEntryName, active && styles.desktopEntryNameActive]}>{entry.name}</Text>
                        <Text numberOfLines={1} style={styles.desktopEntryUsername}>{entry.username || '未填写账号'}</Text>
                      </View>
                    </Pressable>
                  );
                }) : (
                  <View style={styles.desktopSidebarEmpty}>
                    <Text style={styles.desktopSidebarEmptyText}>{searching ? '没有匹配的密码记录' : '点击右上角 + 添加'}</Text>
                    {searching ? <Pressable accessibilityRole="button" onPress={() => setSearchQuery('')} style={styles.desktopSidebarEmptyAction}><Text style={styles.emptyButtonText}>清除搜索</Text></Pressable> : null}
                  </View>
                )}
              </ScrollView>
            </View>
          }
        >
          {selectedEntry ? (
            <ScrollView contentContainerStyle={styles.desktopDetailContent} showsVerticalScrollIndicator={false}>
              <View style={styles.desktopDetailHeader}>
                <View style={[styles.entryMonogram, { backgroundColor: avatarTone(selectedEntry.name).backgroundColor }]}>
                  <Text style={[styles.entryMonogramText, { color: avatarTone(selectedEntry.name).color }]}>{selectedEntry.name.slice(0, 1).toUpperCase()}</Text>
                </View>
                <View style={styles.desktopDetailTitleCopy}>
                  <Text style={styles.desktopDetailTitle}>{selectedEntry.name}</Text>
                  <Text style={styles.desktopDetailMeta}>更新于 {selectedEntry.updatedAt.slice(0, 10)}</Text>
                </View>
                <View style={styles.desktopDetailActions}>
                  <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/vault/entry', params: { id: selectedEntry.id } })} style={({ pressed }) => [styles.desktopActionBtn, pressed && styles.pressed]}>
                    <SymbolView name={{ android: 'edit', ios: 'pencil', web: 'edit' }} size={15} tintColor={colors.inkSoft} type="hierarchical" />
                    <Text style={styles.desktopActionText}>编辑</Text>
                  </Pressable>
                  <Pressable accessibilityLabel="删除密码记录" accessibilityRole="button" onPress={() => confirmDeleteEntry(selectedEntry.id)} style={({ pressed }) => [styles.desktopActionBtn, styles.desktopDeleteBtn, pressed && styles.pressed]}>
                    <SymbolView name={{ android: 'delete_outline', ios: 'trash', web: 'delete_outline' }} size={15} tintColor={colors.danger} type="hierarchical" />
                    <Text style={styles.desktopDeleteText}>删除</Text>
                  </Pressable>
                </View>
              </View>

              <View style={styles.desktopFieldCard}>
                <View style={styles.desktopFieldRow}>
                  <View style={styles.desktopFieldCopy}>
                    <Text style={styles.desktopFieldLabel}>账号</Text>
                    <Text selectable={Boolean(selectedEntry.username)} style={[styles.desktopFieldValue, !selectedEntry.username && styles.desktopFieldMuted]}>{selectedEntry.username || '未填写'}</Text>
                  </View>
                  {selectedEntry.username ? (
                    <Pressable accessibilityLabel={copiedField === 'username' ? '账号已复制' : '复制账号'} accessibilityRole="button" onPress={() => void copyField('username', selectedEntry.username)} style={({ pressed }) => [styles.desktopInlineBtn, pressed && styles.pressed]}>
                      <Text style={styles.desktopInlineBtnText}>{copiedField === 'username' ? '已复制' : '复制'}</Text>
                    </Pressable>
                  ) : null}
                </View>

                <View style={styles.desktopFieldDivider} />

                <View style={styles.desktopFieldRow}>
                  <View style={styles.desktopFieldCopy}>
                    <Text style={styles.desktopFieldLabel}>密码</Text>
                    <Text selectable={passwordVisible} style={[styles.desktopFieldValue, styles.desktopPasswordValue]}>{passwordVisible ? selectedEntry.password : '••••••••••••'}</Text>
                  </View>
                  <View style={styles.desktopFieldButtons}>
                    <Pressable accessibilityLabel={passwordVisible ? '隐藏密码' : '显示密码'} accessibilityRole="button" onPress={() => setPasswordVisible((value) => !value)} style={({ pressed }) => [styles.desktopInlineIconBtn, pressed && styles.pressed]}>
                      <SymbolView name={{ android: passwordVisible ? 'visibility_off' : 'visibility', ios: passwordVisible ? 'eye.slash' : 'eye', web: passwordVisible ? 'visibility_off' : 'visibility' }} size={16} tintColor={colors.inkSoft} type="hierarchical" />
                    </Pressable>
                    <Pressable accessibilityLabel={copiedField === 'password' ? '密码已复制' : '复制密码'} accessibilityRole="button" disabled={!selectedEntry.password} onPress={() => void copyField('password', selectedEntry.password)} style={({ pressed }) => [styles.desktopInlineBtn, !selectedEntry.password && styles.disabled, pressed && styles.pressed]}>
                      <Text style={styles.desktopInlineBtnText}>{copiedField === 'password' ? '已复制' : '复制'}</Text>
                    </Pressable>
                  </View>
                </View>

                {selectedEntry.url ? <>
                  <View style={styles.desktopFieldDivider} />
                  <View style={styles.desktopFieldRow}>
                    <View style={styles.desktopFieldCopy}>
                      <Text style={styles.desktopFieldLabel}>网址</Text>
                      <Text selectable style={styles.desktopFieldValue}>{selectedEntry.url}</Text>
                    </View>
                    <Pressable accessibilityLabel={copiedField === 'url' ? '网址已复制' : '复制网址'} accessibilityRole="button" onPress={() => void copyField('url', selectedEntry.url)} style={({ pressed }) => [styles.desktopInlineBtn, pressed && styles.pressed]}>
                      <Text style={styles.desktopInlineBtnText}>{copiedField === 'url' ? '已复制' : '复制'}</Text>
                    </Pressable>
                  </View>
                </> : null}

                {selectedEntry.note ? <>
                  <View style={styles.desktopFieldDivider} />
                  <View style={styles.desktopFieldRow}>
                    <View style={styles.desktopFieldCopy}>
                      <Text style={styles.desktopFieldLabel}>备注</Text>
                      <Text selectable style={styles.desktopFieldValue}>{selectedEntry.note}</Text>
                    </View>
                  </View>
                </> : null}
              </View>
            </ScrollView>
          ) : (
            <View style={styles.desktopEmptyPane}>
              <View style={styles.emptyIcon}><SymbolView name={searching ? { android: 'search_off', ios: 'magnifyingglass', web: 'search_off' } : { android: 'key', ios: 'key', web: 'key' }} size={26} tintColor={colors.life} type="hierarchical" /></View>
              <Text style={styles.emptyTitle}>{searching ? '没有匹配的密码记录' : '密码本还是空的'}</Text>
              <Text style={styles.emptyText}>{searching ? '换一个关键词试试。' : '全部内容加密存储在本机。'}</Text>
              <Pressable accessibilityRole="button" onPress={() => searching ? setSearchQuery('') : router.push('/vault/entry')} style={styles.emptyButton}><Text style={styles.emptyButtonText}>{searching ? '清除搜索' : '添加第一条密码'}</Text></Pressable>
            </View>
          )}
        </DesktopSplitPane>
      </SafeAreaView>;
    }

    return <SafeAreaView style={styles.safeArea}>
      <ToolPageHeader onBack={() => router.back()} right={headerRight} title="我的密码本" />
      <AppKeyboardAvoidingView key="unlocked" style={styles.flex}>
        <ScrollView contentContainerStyle={styles.content} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View accessibilityRole="search" style={styles.searchField}>
          <View style={styles.searchIcon}><SymbolView name={{ android: 'search', ios: 'magnifyingglass', web: 'search' }} style={{ pointerEvents: 'none' }} size={17} tintColor={searchFocused ? colors.life : colors.inkFaint} type="hierarchical" /></View>
          <TextInput accessibilityLabel="搜索密码名称、账号或网址" autoCapitalize="none" autoCorrect={false} importantForAutofill="no" maxLength={256} onBlur={() => setSearchFocused(false)} onChangeText={setSearchQuery} onFocus={() => setSearchFocused(true)} placeholder="搜索名称、账号或网址" placeholderTextColor={colors.inkFaint} returnKeyType="search" style={styles.searchInput} textContentType="none" value={searchQuery} />
          {searchQuery ? <Pressable accessibilityLabel="清除密码本搜索" accessibilityRole="button" hitSlop={8} onPress={() => setSearchQuery('')} style={({ pressed }) => [styles.clearSearchButton, pressed && styles.clearSearchButtonPressed]}><SymbolView name={{ android: 'close', ios: 'xmark.circle.fill', web: 'close' }} style={{ pointerEvents: 'none' }} size={17} tintColor={colors.inkFaint} type="hierarchical" /></Pressable> : null}
        </View>
        <View style={styles.listHeading}><View><Text style={styles.sectionEyebrow}>{searching ? 'SEARCH RESULTS' : 'PASSWORDS'}</Text><Text accessibilityLiveRegion="polite" style={styles.sectionTitle}>{searching ? `${entries.length} 条匹配结果` : entries.length ? `${entries.length} 条密码记录` : '尚无密码记录'}</Text></View><Pressable accessibilityLabel="新建密码记录" onPress={() => router.push('/vault/entry')} style={styles.addButton}><SymbolView name={{ android: 'add', ios: 'plus', web: 'add' }} size={21} tintColor={colors.onLife} type="hierarchical" /></Pressable></View>
        {entries.length ? <View style={styles.entryList}>{entries.map((entry, index) => <Pressable key={entry.id} accessible accessibilityLabel="打开密码记录" accessibilityRole="button" onPress={() => router.push({ pathname: '/vault/entry', params: { id: entry.id } })} style={({ pressed }) => [styles.entryCard, index > 0 && styles.entryBorder, pressed && styles.pressed]}><View style={[styles.entryMonogram, { backgroundColor: avatarTone(entry.name).backgroundColor }]}><Text style={[styles.entryMonogramText, { color: avatarTone(entry.name).color }]}>{entry.name.slice(0, 1).toUpperCase()}</Text></View><View style={styles.entryCopy}><Text numberOfLines={1} style={styles.entryName}>{entry.name}</Text><Text numberOfLines={1} style={styles.entryUsername}>{entry.username || '未填写账号'}</Text></View><SymbolView name={{ android: 'chevron_right', ios: 'chevron.right', web: 'chevron_right' }} size={18} tintColor={colors.inkFaint} type="hierarchical" /></Pressable>)}</View> : <View style={styles.empty}><View style={styles.emptyIcon}><SymbolView name={searching ? { android: 'search_off', ios: 'magnifyingglass', web: 'search_off' } : { android: 'key', ios: 'key', web: 'key' }} size={26} tintColor={colors.life} type="hierarchical" /></View><Text style={styles.emptyTitle}>{searching ? '没有匹配的密码记录' : '密码本还是空的'}</Text><Text style={styles.emptyText}>{searching ? '换一个关键词试试。' : '全部内容加密存储在本机。'}</Text><Pressable accessibilityRole="button" onPress={() => searching ? setSearchQuery('') : router.push('/vault/entry')} style={styles.emptyButton}><Text style={styles.emptyButtonText}>{searching ? '清除搜索' : '添加第一条密码'}</Text></Pressable></View>}
        </ScrollView>
      </AppKeyboardAvoidingView>
    </SafeAreaView>;
  }

  return <SafeAreaView style={styles.safeArea}>
    <ToolPageHeader onBack={() => router.back()} title="密码" />
    <AppKeyboardAvoidingView key="auth" style={styles.flex}>
      <ScrollView contentContainerStyle={[styles.authContent, isDesktopShell() && desktopFormStyle]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={styles.lockIllustration}><View style={styles.lockRing}><SymbolView name={{ android: 'lock', ios: 'lock.fill', web: 'lock' }} size={31} tintColor={colors.life} type="hierarchical" /></View></View>
        <Text style={styles.authTitle}>{creating ? '创建主密码' : '输入主密码'}</Text>
        <Text style={styles.authHint}>{creating ? '至少 6 个字符，忘记后无法找回。' : '解锁后即可查看密码记录。'}</Text>
        <View style={styles.authForm}>
          <TextInput accessibilityLabel="主密码" autoCapitalize="none" autoCorrect={false} editable={busy === null} importantForAutofill="no" onChangeText={setMasterPassword} onSubmitEditing={() => { if (busy !== null) return; if (creating) confirmInputRef.current?.focus(); else void run('unlock', () => vault.unlock(masterPassword)); }} placeholder="主密码" placeholderTextColor={colors.inkFaint} returnKeyType={creating ? 'next' : 'done'} secureTextEntry style={styles.input} textContentType="none" value={masterPassword} />
          {creating ? <TextInput ref={confirmInputRef} accessibilityLabel="再次输入主密码" autoCapitalize="none" autoCorrect={false} editable={busy === null} importantForAutofill="no" onChangeText={setConfirmation} onSubmitEditing={() => { if (busy !== null) return; void run('create', () => vault.create(masterPassword, confirmation)); }} placeholder="再次输入主密码" placeholderTextColor={colors.inkFaint} returnKeyType="done" secureTextEntry style={[styles.input, styles.confirmationInput]} textContentType="none" value={confirmation} /> : null}
          <Pressable accessibilityRole="button" disabled={busy !== null} onPress={() => void run(creating ? 'create' : 'unlock', () => creating ? vault.create(masterPassword, confirmation) : vault.unlock(masterPassword))} style={({ pressed }) => [styles.primaryButton, busy !== null && styles.disabled, pressed && styles.pressed]}><Text style={styles.primaryButtonText}>{busy === 'create' ? '正在创建…' : busy === 'unlock' ? '正在解锁…' : creating ? '创建密码本' : '解锁'}</Text></Pressable>
          {!creating && vault.biometricAvailable && vault.biometricEnabled ? <Pressable accessibilityRole="button" disabled={busy !== null} onPress={() => void run('unlock', vault.unlockWithBiometrics)} style={({ pressed }) => [styles.secondaryButton, busy !== null && styles.disabled, pressed && styles.pressed]}><SymbolView name={{ android: 'fingerprint', ios: 'faceid', web: 'fingerprint' }} size={21} tintColor={colors.life} type="hierarchical" /><Text style={styles.secondaryButtonText}>{busy === 'unlock' ? '正在解锁…' : '使用生物识别'}</Text></Pressable> : null}
        </View>
        {!creating ? <Pressable accessibilityRole="button" onPress={() => router.push('/vault/forgot-password' as RelativePathString)} style={styles.forgotButton}><Text style={styles.forgotText}>忘记主密码？</Text></Pressable> : null}
      </ScrollView>
    </AppKeyboardAvoidingView>
  </SafeAreaView>;
}

function errorMessage(cause: unknown) { return cause instanceof Error ? cause.message : '请稍后重试。'; }

function normalizeSearchText(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

function fuzzyMatch(value: string, query: string): boolean {
  if (value.includes(query)) return true;
  let queryIndex = 0;
  for (const character of value) {
    if (character === query[queryIndex]) queryIndex += 1;
    if (queryIndex === query.length) return true;
  }
  return false;
}

const styles = createThemedStyles(() => ({
  flex: { flex: 1 }, safeArea: { flex: 1, backgroundColor: colors.paper }, loading: { flex: 1, alignItems: 'center', justifyContent: 'center' }, loadingMark: { color: colors.life, fontFamily: typography.display, fontSize: 30 }, loadingText: { marginTop: spacing.sm, color: colors.inkFaint, fontSize: typography.size.caption },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl },
  searchField: { height: 52, marginTop: spacing.lg, paddingLeft: 7, paddingRight: 6, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet }, searchIcon: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: colors.lifeLight }, searchInput: { flex: 1, height: '100%', paddingHorizontal: spacing.sm, paddingVertical: 0, color: colors.ink, fontSize: typography.size.body }, clearSearchButton: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 19 }, clearSearchButtonPressed: { backgroundColor: colors.lifeLight },
  listHeading: { marginTop: spacing.xl, marginBottom: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, sectionEyebrow: { color: colors.life, fontFamily: typography.mono, fontSize: typography.size.meta, letterSpacing: 1.2 }, sectionTitle: { marginTop: 4, color: colors.ink, fontFamily: typography.display, fontSize: 21, ...TABULAR_NUMS }, addButton: { width: 46, height: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 23, backgroundColor: colors.life },
  entryList: { overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet }, entryCard: { minHeight: 76, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center' }, entryBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.lineSoft }, entryMonogram: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.sunLight }, entryMonogramText: { color: colors.ink, fontFamily: typography.display, fontSize: 18 }, entryCopy: { flex: 1, marginHorizontal: spacing.md }, entryName: { color: colors.ink, fontSize: typography.size.body, fontWeight: '700' }, entryUsername: { marginTop: 5, color: colors.inkFaint, fontSize: typography.size.meta },
  empty: { padding: spacing.xl, alignItems: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet }, emptyIcon: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 28, backgroundColor: colors.paper }, emptyTitle: { marginTop: spacing.lg, color: colors.ink, fontFamily: typography.display, fontSize: 20 }, emptyText: { maxWidth: 260, marginTop: spacing.sm, color: colors.inkSoft, fontSize: typography.size.caption, lineHeight: 19, textAlign: 'center' }, emptyButton: { minHeight: 44, marginTop: spacing.lg, paddingHorizontal: spacing.lg, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.lifeLight }, emptyButtonText: { color: colors.life, fontSize: typography.size.caption, fontWeight: '700' },
  authContent: { padding: spacing.lg, paddingBottom: spacing.xxl }, lockIllustration: { marginTop: spacing.xl, alignItems: 'center' }, lockRing: { width: 76, height: 76, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 38, backgroundColor: colors.sheet }, authTitle: { marginTop: spacing.lg, color: colors.ink, fontFamily: typography.display, fontSize: 28, lineHeight: 36, textAlign: 'center' }, authHint: { marginTop: spacing.sm, color: colors.inkSoft, fontSize: typography.size.caption, lineHeight: 18, textAlign: 'center' }, authForm: { marginTop: spacing.lg, padding: spacing.lg, borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet }, input: { minHeight: 50, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.line, borderRadius: 12, color: colors.ink, backgroundColor: colors.paper, fontSize: typography.size.body }, confirmationInput: { marginTop: spacing.md }, primaryButton: { minHeight: 52, marginTop: spacing.lg, paddingHorizontal: spacing.lg, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.life }, primaryButtonText: { color: colors.onLife, fontSize: typography.size.caption, fontWeight: '800' }, secondaryButton: { minHeight: 50, marginTop: spacing.md, flexDirection: 'row', gap: spacing.sm, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 12 }, secondaryButtonText: { color: colors.life, fontSize: typography.size.caption, fontWeight: '700' },
  desktopSidebar: { width: '100%', flex: 1, minHeight: 0, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: colors.line, backgroundColor: colors.sheetSubtle },
  desktopSidebarTop: { padding: spacing.sm, paddingBottom: spacing.xs, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  desktopSearchField: { flex: 1, minWidth: 0, height: 34, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.sheet },
  desktopSearchInput: { flex: 1, minWidth: 0, height: 32, padding: 0, color: colors.ink, fontSize: typography.size.caption },
  desktopClearButton: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  desktopAddButton: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: colors.life },
  desktopCount: { paddingHorizontal: spacing.md, paddingBottom: spacing.xs, color: colors.inkFaint, fontSize: typography.size.meta, ...TABULAR_NUMS },
  desktopListContent: { padding: spacing.xs, paddingBottom: spacing.lg, gap: 2 },
  desktopEntryRow: { minHeight: 54, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderRadius: 8 },
  desktopEntryRowActive: { backgroundColor: colors.lifeLight },
  desktopMonogram: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 9 },
  desktopMonogramText: { fontFamily: typography.display, fontSize: 15 },
  desktopEntryCopy: { flex: 1, minWidth: 0 },
  desktopEntryName: { color: colors.ink, fontSize: 13.5, fontWeight: '600' },
  desktopEntryNameActive: { color: colors.lifeDeep },
  desktopEntryUsername: { marginTop: 2, color: colors.inkFaint, fontSize: typography.size.meta },
  desktopSidebarEmpty: { padding: spacing.lg, alignItems: 'center' },
  desktopSidebarEmptyText: { color: colors.inkFaint, fontSize: typography.size.meta, textAlign: 'center' },
  desktopSidebarEmptyAction: { marginTop: spacing.sm, minHeight: 30, paddingHorizontal: spacing.md, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: colors.lifeLight },
  desktopDetailContent: { width: '100%', maxWidth: 680, paddingHorizontal: 32, paddingVertical: 28 },
  desktopDetailHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  desktopDetailTitleCopy: { flex: 1, minWidth: 0 },
  desktopDetailTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 24 },
  desktopDetailMeta: { marginTop: 3, color: colors.inkFaint, fontSize: typography.size.meta, ...TABULAR_NUMS },
  desktopDetailActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  desktopActionBtn: { minHeight: 32, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.sheet },
  desktopActionText: { color: colors.inkSoft, fontSize: typography.size.meta, fontWeight: '600' },
  desktopDeleteBtn: { borderColor: colors.dangerLine, backgroundColor: colors.dangerLight },
  desktopDeleteText: { color: colors.danger, fontSize: typography.size.meta, fontWeight: '600' },
  desktopFieldCard: { marginTop: spacing.xl, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.sheet, overflow: 'hidden' },
  desktopFieldRow: { minHeight: 62, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  desktopFieldCopy: { flex: 1, minWidth: 0 },
  desktopFieldLabel: { color: colors.inkFaint, fontSize: typography.size.meta, fontWeight: '600' },
  desktopFieldValue: { marginTop: 4, color: colors.ink, fontSize: 14, lineHeight: 20 },
  desktopFieldMuted: { color: colors.inkFaint },
  desktopPasswordValue: { fontFamily: typography.mono, letterSpacing: 1 },
  desktopFieldButtons: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  desktopInlineIconBtn: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center', borderRadius: 7, backgroundColor: colors.sheetSubtle },
  desktopInlineBtn: { minHeight: 30, paddingHorizontal: spacing.sm, alignItems: 'center', justifyContent: 'center', borderRadius: 7, backgroundColor: colors.lifeLight },
  desktopInlineBtnText: { color: colors.lifeDeep, fontSize: typography.size.meta, fontWeight: '700' },
  desktopFieldDivider: { height: StyleSheet.hairlineWidth, marginHorizontal: spacing.lg, backgroundColor: colors.lineSoft },
  desktopEmptyPane: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  forgotButton: { minHeight: 44, alignItems: 'center', justifyContent: 'center' }, forgotText: { color: colors.inkFaint, fontSize: typography.size.caption, textDecorationLine: 'underline' }, disabled: { opacity: 0.4 }, pressed: { opacity: 0.72 },
}));
