import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { SymbolView } from 'expo-symbols';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Platform, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { feedback } from '../../shared/feedback';
import { PROFILE_COLLECTION_FIELDS, type ProfileCollectionField, type ProfileCollectionRequest } from '@still-alive/types';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import ProfileCollectionCrypto from './profile-collection-crypto.dom';
import type { ProfileCollectionCryptoCommand, ProfileCollectionCryptoResult } from './profile-collection-crypto.types';
import { useAppState } from '../../application/state/app-state';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';
import { encodeProfileCollectionInvitation, PROFILE_COLLECTION_INVITATION_DAYS, profileCollectionInvitationUrl } from './profile-collection';
import type { ProfileCollectionInvitationV2 } from './profile-collection';
import { buildProfileCollectionFormFields, PROFILE_COLLECTION_FIELD_COPY, type ProfileCollectionTagOption } from './profile-collection-form';
import { createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { desktopFormStyle } from '../../shared/theme/desktop-layout';
import { ToolPageHeader } from '../../shared/components/tool-page-header';
import { executeProfileCollectionCrypto, isNativeProfileCollectionCryptoAvailable } from './profile-collection-crypto';
import { ProfileCollectionProgress } from './profile-collection-progress';

const FIELD_OPTIONS = PROFILE_COLLECTION_FIELDS.map((id) => ({ id, ...PROFILE_COLLECTION_FIELD_COPY[id] }));

export default function ProfileCollectionInviteScreen() {
  const router = useRouter();
  const { personId, requestId } = useLocalSearchParams<{ personId?: string; requestId?: string }>();
  const { createProfileCollectionRequest, getProfileCollectionRequest, people, tagDefinitions, tagGroups } = useAppState();
  const person = people.find((item) => item.id === personId);
  const availableFields = useMemo(() => FIELD_OPTIONS, []);
  const [selectedFields, setSelectedFields] = useState<ProfileCollectionField[]>(() => availableFields.map((option) => option.id));
  const [busy, setBusy] = useState(false);
  const [createdInvite, setCreatedInvite] = useState<{ id: string; link: string; expiresAt: string } | null>(null);
  const [revealInviteLink, setRevealInviteLink] = useState(false);
  const [inviteAction, setInviteAction] = useState<'copy' | 'share' | null>(null);
  const [cryptoCommand, setCryptoCommand] = useState<ProfileCollectionCryptoCommand | null>(null);
  const activeCryptoIdRef = useRef<number | null>(null);
  const desktop = isDesktopShell();

  useEffect(() => {
    if (!requestId) return;
    let active = true;
    void getProfileCollectionRequest(requestId).then((request) => {
      if (!active || !request || !request.invitationUrl) return;
      if (request.status !== 'pending' || new Date(request.expiresAt).getTime() <= Date.now()) {
        feedback.notice('这个邀请已经过期或已使用，请重新生成');
        return;
      }
      setSelectedFields(request.fields);
      setInviteAction(null);
      setCreatedInvite({ id: request.id, link: request.invitationUrl, expiresAt: request.expiresAt });
    }).catch((cause: unknown) => {
      if (active) feedback.alert('无法读取邀请', cause instanceof Error ? cause.message : '请稍后重试。');
    });
    return () => { active = false; };
  }, [getProfileCollectionRequest, requestId]);

  const copyInvite = useCallback(async (link: string) => {
    try {
      await Clipboard.setStringAsync(link);
      setInviteAction('copy');
      feedback.notice('邀请链接已复制');
    } catch (cause: unknown) {
      setInviteAction('copy');
      setRevealInviteLink(true);
      feedback.alert('复制失败', `${cause instanceof Error ? cause.message : '无法写入剪贴板。'}\n请手动选择下方显示的邀请链接复制。`);
    }
  }, []);

  const shareInvite = useCallback(async (link: string) => {
    try {
      const result = await Share.share({ message: `我最近在「仍在」记录关于你的点滴，如果你愿意，很希望能邀请你一同参与。点击链接就能填写，完成后把回信链接分享给我就好。\n\n${link}`, url: link, title: '有些事，想听你自己说' });
      if (result.action === Share.dismissedAction) {
        feedback.notice('已取消分享，可以稍后复制或再次分享');
        return;
      }
      setInviteAction('share');
      feedback.notice('邀请已分享');
    } catch (cause: unknown) {
      feedback.alert('分享失败，但邀请已创建', cause instanceof Error ? cause.message : '可以在下方复制链接后手动发送。');
    }
  }, []);

  const toggleField = (field: ProfileCollectionField) => setSelectedFields((current) => current.includes(field) ? current.filter((item) => item !== field) : [...current, field]);

  const createInvitation = () => {
    if (!person || busy) return;
    if (!selectedFields.length) {
      feedback.alert('至少选择一个问题');
      return;
    }
    setBusy(true);
    const command = { id: Date.now(), type: 'generate-key-pair' } as const;
    activeCryptoIdRef.current = command.id;
    if (Platform.OS === 'ios' && isNativeProfileCollectionCryptoAvailable) void executeProfileCollectionCrypto(command).then(handleCryptoResult);
    else setCryptoCommand(command);
  };

  const handleCryptoResult = useCallback(async (result: ProfileCollectionCryptoResult) => {
    if (activeCryptoIdRef.current !== result.id) return;
    activeCryptoIdRef.current = null;
    setCryptoCommand(null);
    if (!result.ok) {
      setBusy(false);
      feedback.alert('无法创建邀请', result.error);
      return;
    }
    if (result.type !== 'generate-key-pair') return;
    if (!person) {
      setBusy(false);
      return;
    }
    const nextRequestId = randomUUID();
    const createdAt = new Date();
    const expiresAt = new Date(createdAt.getTime() + PROFILE_COLLECTION_INVITATION_DAYS * 24 * 60 * 60 * 1000);
    const tagMap: Record<string, string> = {};
    const tagOptions: ProfileCollectionTagOption[] = selectedFields.includes('customTags') ? tagDefinitions.map((tag) => {
      const temporaryId = randomUUID().replaceAll('-', '');
      tagMap[temporaryId] = tag.id;
      return { id: temporaryId, label: tag.name, group: tag.groupId ? tagGroups.find((group) => group.id === tag.groupId)?.name ?? null : null };
    }) : [];
    const request: ProfileCollectionRequest = {
      id: nextRequestId,
      personId: person.id,
      fields: selectedFields,
      tagMap,
      expiresAt: expiresAt.toISOString(),
      status: 'pending',
      createdAt: createdAt.toISOString(),
      consumedAt: null,
    };
    const invitation: ProfileCollectionInvitationV2 = { v: 2, id: nextRequestId, exp: request.expiresAt, pk: result.publicKey, fields: buildProfileCollectionFormFields(selectedFields, tagOptions) };
    try {
      const link = profileCollectionInvitationUrl(encodeProfileCollectionInvitation(invitation));
      await createProfileCollectionRequest({ ...request, invitationUrl: link }, result.privateKeyJwk);
      setCreatedInvite({ id: request.id, link, expiresAt: request.expiresAt });
      setInviteAction(null);
      setBusy(false);
    } catch (cause) {
      setBusy(false);
      feedback.alert('邀请创建失败', cause instanceof Error ? cause.message : '请稍后重试。');
    }
  }, [createProfileCollectionRequest, person, selectedFields, tagDefinitions, tagGroups]);

  if (!person) return <SafeAreaView style={styles.safeArea}><ToolPageHeader onBack={() => router.back()} title="邀请对方填写" /><Text style={styles.missing}>这个人物不存在或已被删除。</Text></SafeAreaView>;

  return <SafeAreaView style={styles.safeArea}>
    <ToolPageHeader onBack={() => router.back()} title="邀请对方填写" />
    <ScrollView contentContainerStyle={[styles.content, desktop && desktopFormStyle]} showsVerticalScrollIndicator={false}>
      {createdInvite ? null : <View style={styles.intro}>
        <Text style={styles.introEyebrow}>请本人补充</Text>
        <Text accessibilityRole="header" style={styles.introTitle}>哪些信息，想听对方亲自回答？</Text>
        <Text style={styles.introText}>勾选想让对方回答的内容，对方可跳过任意一项。邀请 7 天内有效，回信只在这台设备上解密。</Text>
      </View>}
      <ProfileCollectionProgress stage={createdInvite ? 'send' : 'choose'} />
      {createdInvite ? (
        <View style={styles.successCard}>
          <Text accessibilityRole="header" style={styles.successTitle}>把邀请链接发给对方</Text>
          <Text style={styles.successText}>对方填完后会发回一条回信链接，收到后按提示回到「仍在」确认导入；也可以在「人物」页右上角粘贴回信。</Text>
          <Text style={styles.expiryText}>有效至 {formatExpiry(createdInvite.expiresAt)}</Text>
          {revealInviteLink ? <Text selectable style={styles.linkText}>{createdInvite.link}</Text> : null}
          {inviteAction ? <>
            <Pressable accessibilityRole="button" onPress={() => router.replace('/profile-collection/import')} style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}><Text style={styles.primaryButtonText}>下一步：导入回信</Text></Pressable>
            {desktop
              ? <Pressable accessibilityRole="button" onPress={() => void copyInvite(createdInvite.link)} style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}><Text style={styles.secondaryButtonText}>再次复制邀请链接</Text></Pressable>
              : inviteAction === 'share'
                ? <Pressable accessibilityRole="button" onPress={() => void copyInvite(createdInvite.link)} style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}><Text style={styles.secondaryButtonText}>复制邀请链接</Text></Pressable>
                : <Pressable accessibilityRole="button" onPress={() => void shareInvite(createdInvite.link)} style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}><Text style={styles.secondaryButtonText}>再次分享邀请链接</Text></Pressable>}
          </> : desktop
            ? <Pressable accessibilityRole="button" onPress={() => void copyInvite(createdInvite.link)} style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}><Text style={styles.primaryButtonText}>复制邀请链接</Text></Pressable>
            : <>
              <Pressable accessibilityRole="button" onPress={() => void shareInvite(createdInvite.link)} style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}><Text style={styles.primaryButtonText}>分享邀请链接</Text></Pressable>
              <Pressable accessibilityRole="button" onPress={() => void copyInvite(createdInvite.link)} style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}><Text style={styles.secondaryButtonText}>复制邀请链接</Text></Pressable>
            </>}
        </View>
      ) : <>
      <View style={styles.fieldHeader}>
        <Text accessibilityRole="header" style={styles.fieldHeaderTitle}>对方可以填写</Text>
        <Text accessibilityLiveRegion="polite" style={[styles.fieldHeaderCount, !selectedFields.length && styles.fieldHeaderNeedsSelection]}>{selectedFields.length ? `已选 ${selectedFields.length} / ${availableFields.length}` : '至少选 1 项'}</Text>
      </View>
      <View style={styles.fieldList}>
        {availableFields.map((option, index) => {
          const selected = selectedFields.includes(option.id);
          return <Pressable key={option.id} accessibilityRole="checkbox" accessibilityState={{ checked: selected }} onPress={() => toggleField(option.id)} style={[styles.fieldRow, index === availableFields.length - 1 && styles.fieldRowLast]}>
            <View style={[styles.checkbox, selected && styles.checkboxSelected]}>{selected ? <SymbolView name={{ android: 'check', ios: 'checkmark', web: 'check' }} size={14} tintColor={colors.onLife} type="hierarchical" /> : null}</View>
            <View style={styles.fieldCopy}><Text style={styles.fieldTitle}>{option.label}</Text>{option.hint ? <Text style={styles.fieldHint}>{option.hint}</Text> : null}</View>
          </Pressable>;
        })}
      </View>
      <Pressable accessibilityRole="button" disabled={busy || !selectedFields.length} onPress={createInvitation} style={[styles.primaryButton, (busy || !selectedFields.length) && styles.primaryButtonDisabled]}><Text style={styles.primaryButtonText}>{busy ? '正在生成安全邀请…' : '生成邀请链接'}</Text></Pressable>
      </>}
    </ScrollView>
    {Platform.OS === 'ios' && isNativeProfileCollectionCryptoAvailable ? null : <View style={[styles.cryptoWorker, { pointerEvents: 'none' }]}><ProfileCollectionCrypto command={cryptoCommand} dom={{ style: styles.cryptoDom }} onResult={handleCryptoResult} /></View>}
  </SafeAreaView>;
}

function formatExpiry(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, '0')}.${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

const styles = createThemedStyles(() => ({
  safeArea: { flex: 1, backgroundColor: colors.paper },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl },
  intro: { padding: spacing.lg, borderRadius: 14, backgroundColor: colors.life },
  introEyebrow: { color: colors.sunInk, fontFamily: typography.mono, fontSize: typography.size.meta, letterSpacing: 1.2 },
  introTitle: { marginTop: spacing.md, color: colors.onLife, fontFamily: typography.display, fontSize: 25, lineHeight: 34 },
  introText: { marginTop: spacing.sm, color: colors.onLife, opacity: 0.72, fontSize: 11, lineHeight: 19 },
  fieldHeader: { marginTop: spacing.lg, marginBottom: spacing.sm, paddingHorizontal: spacing.xs, flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.sm },
  fieldHeaderTitle: { color: colors.inkSoft, fontSize: typography.size.caption, fontWeight: '700' },
  fieldHeaderCount: { color: colors.inkSoft, fontSize: typography.size.meta, fontWeight: '700', ...TABULAR_NUMS },
  fieldHeaderNeedsSelection: { color: colors.life, fontWeight: '800' },
  fieldList: { paddingHorizontal: spacing.md, overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.sheet },
  fieldRow: { minHeight: 72, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  fieldRowLast: { borderBottomWidth: 0 },
  checkbox: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 12 },
  checkboxSelected: { borderColor: colors.life, backgroundColor: colors.life },
  fieldCopy: { flex: 1, marginLeft: spacing.md },
  fieldTitle: { color: colors.ink, fontSize: 13, fontWeight: '600' },
  fieldHint: { marginTop: 5, color: colors.inkFaint, fontSize: 11 },
  primaryButton: { minHeight: 54, marginTop: spacing.xl, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.life },
  primaryButtonDisabled: { opacity: 0.42 },
  primaryButtonText: { color: colors.onLife, fontSize: 12, fontWeight: '700' },
  secondaryButton: { minHeight: 44, marginTop: spacing.sm, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 12 },
  secondaryButtonText: { color: colors.life, fontSize: 11, fontWeight: '700' },
  successCard: { marginTop: spacing.lg, padding: spacing.lg, borderWidth: 1, borderColor: colors.lifeLine, borderRadius: 14, backgroundColor: colors.sheet },
  successTitle: { color: colors.ink, fontFamily: typography.display, fontSize: 22 },
  successText: { marginTop: spacing.sm, color: colors.inkSoft, fontSize: 11, lineHeight: 18 },
  linkText: { marginTop: spacing.md, padding: spacing.md, borderWidth: 1, borderColor: colors.line, borderRadius: 10, backgroundColor: colors.paper, color: colors.ink, fontSize: 11, lineHeight: 17 },
  expiryText: { marginTop: spacing.sm, color: colors.inkFaint, fontSize: 11, ...TABULAR_NUMS },
  pressed: { opacity: 0.72 },
  missing: { margin: spacing.xl, color: colors.inkSoft },
  cryptoWorker: { position: 'absolute', width: 1, height: 1, opacity: 0 },
  cryptoDom: { width: 1, height: 1, opacity: 0 },
}));
