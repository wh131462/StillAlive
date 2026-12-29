import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import * as Clipboard from 'expo-clipboard';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import type { LanDiscoveredPeer, LanPeerRecord, LanPlatform, LanSessionInfo } from '@still-alive/types';
import { useLanSync } from '../../application/lan-sync/lan-sync-provider';
import { feedback } from '../../shared/feedback';
import { createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { reportLanError } from './lan-errors';

function platformLabel(platform: LanPlatform): string {
  switch (platform) {
    case 'ios': return 'iOS';
    case 'android': return 'Android';
    case 'macos': return 'macOS';
    case 'windows': return 'Windows';
    case 'linux': return 'Linux';
    default: return '设备';
  }
}

function platformIcon(platform: LanPlatform) {
  if (platform === 'ios' || platform === 'android') {
    return { android: 'smartphone', ios: 'iphone', web: 'smartphone' } as const;
  }
  return { android: 'laptop', ios: 'laptopcomputer', web: 'laptop' } as const;
}

interface LanPeerSidebarProps {
  onOpenManualConnect(): void;
  onSelectPeer(peerDeviceId: string): void;
  selectedPeerId: string | null;
}

export function LanPeerSidebar({ onOpenManualConnect, onSelectPeer, selectedPeerId }: LanPeerSidebarProps) {
  const {
    available,
    busy,
    connectToPeer,
    deviceName,
    discoveredPeers,
    nodeInfo,
    refreshDiscovery,
    running,
    savedPeers,
    sessions,
    setDeviceName,
    startService,
    stopService,
    unreadByPeer,
  } = useLanSync();

  const [ipIndex, setIpIndex] = useState(0);
  const addresses = nodeInfo?.addresses ?? [];
  const hasIp = running && addresses.length > 0;
  const currentAddress = hasIp ? addresses[ipIndex % addresses.length] : null;
  const extraIpCount = hasIp && addresses.length > 1 ? addresses.length - 1 : 0;
  const endpointText = running && currentAddress && nodeInfo
    ? `${currentAddress}:${nodeInfo.port}`
    : running
      ? '无可用局域网 IP'
      : '未开启';

  const copyEndpoint = async () => {
    if (!hasIp || !currentAddress || !nodeInfo) return;
    const value = `${currentAddress}:${nodeInfo.port}`;
    await Clipboard.setStringAsync(value);
    feedback.notice(`已复制地址：${value}`);
  };

  const cycleAddress = () => {
    if (addresses.length <= 1) return;
    setIpIndex((current) => (current + 1) % addresses.length);
  };

  const renameDevice = () => {
    feedback.prompt('设备名称', '在局域网中向其他设备展示的名称', (value) => {
      void setDeviceName(value).catch((cause: unknown) => {
        feedback.alert('修改失败', reportLanError('lan.device.rename.failed', cause, '修改设备名称失败，请稍后重试。'));
      });
    }, deviceName);
  };

  const connectPeer = (host: string, port: number, deviceId: string) => {
    onSelectPeer(deviceId);
    void connectToPeer(host, port).catch((cause: unknown) => {
      feedback.alert('连接失败', reportLanError('lan.connect.failed', cause, '无法连接到该设备，请确认对方已开启互联，且与本机处于同一局域网。', { host, port }));
    });
  };

  const discoveredIds = new Set(discoveredPeers.map((p) => p.deviceId));
  const offlineSavedPeers = savedPeers.filter((p) => !discoveredIds.has(p.deviceId));

  return (
    <ScrollView contentContainerStyle={styles.container} showsVerticalScrollIndicator={false}>
      <View style={styles.nodeCard}>
        <View style={styles.nodeHeader}>
          <View style={styles.nodeTitleWrap}>
            <View style={[styles.statusDot, running && styles.statusDotOn]} />
            <Text numberOfLines={1} style={styles.nodeName}>{deviceName}</Text>
            <Pressable accessibilityLabel="修改设备名称" accessibilityRole="button" onPress={renameDevice} style={styles.iconBtn}>
              <SymbolView name={{ android: 'edit', ios: 'pencil', web: 'edit' }} size={15} tintColor={colors.inkFaint} type="hierarchical" />
            </Pressable>
          </View>
          <Pressable
            accessibilityRole="switch"
            accessibilityState={{ checked: running }}
            disabled={busy || !available}
            onPress={() => void (running ? stopService() : startService())}
            style={[styles.toggleButton, running && styles.toggleButtonOn, (!available || busy) && styles.disabled]}
          >
            <Text style={[styles.toggleText, running && styles.toggleTextOn]}>
              {!available ? '不支持' : busy ? '处理中' : running ? '已开启' : '开启'}
            </Text>
          </Pressable>
        </View>

        <View style={styles.nodeMetaRow}>
          <Pressable
            accessibilityLabel={hasIp ? `复制地址 ${endpointText}` : endpointText}
            disabled={!hasIp}
            onPress={() => void copyEndpoint()}
            style={({ pressed }) => [styles.endpointChip, pressed && hasIp && styles.pressed]}
          >
            <SymbolView
              name={{
                android: running && !hasIp ? 'wifi_off' : 'wifi',
                ios: running && !hasIp ? 'wifi.slash' : 'wifi',
                web: running && !hasIp ? 'wifi_off' : 'wifi',
              }}
              size={14}
              tintColor={hasIp ? colors.life : colors.inkFaint}
              type="hierarchical"
            />
            <Text numberOfLines={1} style={[styles.endpointText, hasIp && styles.endpointTextOn]}>{endpointText}</Text>
            {hasIp ? <SymbolView name={{ android: 'content_copy', ios: 'doc.on.doc', web: 'content_copy' }} size={13} tintColor={colors.life} type="hierarchical" /> : null}
          </Pressable>
          {extraIpCount > 0 ? (
            <Pressable
              accessibilityLabel={`切换网卡地址，共 ${addresses.length} 个`}
              accessibilityRole="button"
              onPress={cycleAddress}
              style={({ pressed }) => [styles.ipCountChip, pressed && styles.pressed]}
            >
              <Text style={styles.ipCountText}>{`+${extraIpCount}`}</Text>
            </Pressable>
          ) : null}
          <Pressable accessibilityLabel="手动连接" accessibilityRole="button" onPress={onOpenManualConnect} style={({ pressed }) => [styles.manualButton, pressed && styles.pressed]}>
            <SymbolView name={{ android: 'add_link', ios: 'link.badge.plus', web: 'add_link' }} size={16} tintColor={colors.life} type="hierarchical" />
            <Text style={styles.manualText}>手动</Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionLabel}>附近设备</Text>
        {running ? (
          <Pressable accessibilityLabel="刷新发现" accessibilityRole="button" onPress={() => void refreshDiscovery()} style={styles.iconBtn}>
            <SymbolView name={{ android: 'refresh', ios: 'arrow.clockwise', web: 'refresh' }} size={16} tintColor={colors.inkSoft} type="hierarchical" />
          </Pressable>
        ) : null}
      </View>

      <View style={styles.listCard}>
        {!discoveredPeers.length ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyText}>{running ? '正在扫描同一局域网设备…' : '开启服务后自动发现附近设备'}</Text>
          </View>
        ) : discoveredPeers.map((peer, index) => (
          <DiscoveredPeerRow
            key={peer.deviceId}
            last={index === discoveredPeers.length - 1}
            onPress={() => {
              const session = sessions[peer.deviceId];
              if (session?.state === 'connected') onSelectPeer(peer.deviceId);
              else connectPeer(peer.host, peer.port, peer.deviceId);
            }}
            peer={peer}
            selected={selectedPeerId === peer.deviceId}
            session={sessions[peer.deviceId]}
            unread={unreadByPeer[peer.deviceId] ?? 0}
          />
        ))}
      </View>

      {offlineSavedPeers.length ? (
        <>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionLabel}>已连接 / 信任</Text>
          </View>
          <View style={styles.listCard}>
            {offlineSavedPeers.map((peer, index) => (
              <SavedPeerRow
                key={peer.deviceId}
                last={index === offlineSavedPeers.length - 1}
                onConnect={peer.lastHost && peer.lastPort ? () => connectPeer(peer.lastHost!, peer.lastPort!, peer.deviceId) : undefined}
                onSelect={() => onSelectPeer(peer.deviceId)}
                peer={peer}
                selected={selectedPeerId === peer.deviceId}
                session={sessions[peer.deviceId]}
                unread={unreadByPeer[peer.deviceId] ?? 0}
              />
            ))}
          </View>
        </>
      ) : null}
    </ScrollView>
  );
}

function DiscoveredPeerRow({
  last,
  onPress,
  peer,
  selected,
  session,
  unread,
}: {
  last: boolean;
  onPress(): void;
  peer: LanDiscoveredPeer;
  selected: boolean;
  session?: LanSessionInfo;
  unread: number;
}) {
  const connected = session?.state === 'connected';
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.peerRow, last && styles.peerRowLast, selected && styles.peerRowSelected, pressed && styles.pressed]}
    >
      <View style={[styles.peerIcon, connected && styles.peerIconOn]}>
        <SymbolView name={platformIcon(peer.platform)} size={19} tintColor={connected ? colors.onLife : colors.life} type="hierarchical" />
      </View>
      <View style={styles.peerCopy}>
        <Text numberOfLines={1} style={styles.peerName}>{peer.deviceName}</Text>
        <Text numberOfLines={1} style={styles.peerMeta}>{`${platformLabel(peer.platform)} · ${peer.host}:${peer.port}`}</Text>
      </View>
      {unread > 0 ? <View style={styles.unreadBadge}><Text style={styles.unreadText}>{unread}</Text></View> : null}
      <View style={[styles.stateChip, connected && styles.stateChipOn]}>
        <Text style={[styles.stateText, connected && styles.stateTextOn]}>{connected ? '已连接' : '连接'}</Text>
      </View>
    </Pressable>
  );
}

function SavedPeerRow({
  last,
  onConnect,
  onSelect,
  peer,
  selected,
  session,
  unread,
}: {
  last: boolean;
  onConnect?: () => void;
  onSelect(): void;
  peer: LanPeerRecord;
  selected: boolean;
  session?: LanSessionInfo;
  unread: number;
}) {
  const connected = session?.state === 'connected';
  return (
    <View style={[styles.peerRow, styles.peerRowSplit, last && styles.peerRowLast, selected && styles.peerRowSelected]}>
      <Pressable
        accessibilityRole="button"
        onPress={onSelect}
        style={({ pressed }) => [styles.peerRowMain, pressed && styles.pressed]}
      >
        <View style={[styles.peerIcon, connected && styles.peerIconOn]}>
          <SymbolView name={platformIcon(peer.platform)} size={19} tintColor={connected ? colors.onLife : colors.inkSoft} type="hierarchical" />
        </View>
        <View style={styles.peerCopy}>
          <View style={styles.peerNameLine}>
            <Text numberOfLines={1} style={styles.peerName}>{peer.deviceName}</Text>
            {peer.trusted ? <SymbolView name={{ android: 'verified_user', ios: 'checkmark.shield.fill', web: 'verified_user' }} size={14} tintColor={colors.life} type="hierarchical" /> : null}
          </View>
          <Text numberOfLines={1} style={styles.peerMeta}>
            {`${platformLabel(peer.platform)}${peer.lastHost && peer.lastPort ? ` · ${peer.lastHost}:${peer.lastPort}` : ' · 离线'}`}
          </Text>
        </View>
        {unread > 0 ? <View style={styles.unreadBadge}><Text style={styles.unreadText}>{unread}</Text></View> : null}
      </Pressable>
      {connected ? (
        <View style={[styles.stateChip, styles.stateChipOn]}><Text style={[styles.stateText, styles.stateTextOn]}>已连接</Text></View>
      ) : onConnect ? (
        <Pressable accessibilityRole="button" onPress={onConnect} style={styles.stateChip}>
          <Text style={styles.stateText}>重连</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = createThemedStyles(() => ({
  container: { padding: spacing.md, paddingBottom: spacing.xxl },
  nodeCard: {
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.lg,
    backgroundColor: colors.sheet,
    gap: spacing.sm,
  },
  nodeHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  nodeTitleWrap: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
  statusDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.inkFaint },
  statusDotOn: { backgroundColor: colors.life },
  nodeName: { flexShrink: 1, color: colors.ink, fontSize: 15, fontWeight: '700' },
  iconBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 16 },
  toggleButton: {
    minHeight: 32,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 16,
    backgroundColor: colors.sheetSubtle,
  },
  toggleButtonOn: { borderColor: colors.life, backgroundColor: colors.life },
  toggleText: { color: colors.inkSoft, fontSize: 12, fontWeight: '700' },
  toggleTextOn: { color: colors.onLife },
  nodeMetaRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  endpointChip: {
    flex: 1,
    minHeight: 34,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: radius.md,
    backgroundColor: colors.sheetSubtle,
    minWidth: 0,
  },
  endpointText: { flex: 1, color: colors.inkFaint, fontFamily: typography.mono, fontSize: 12, ...TABULAR_NUMS },
  endpointTextOn: { color: colors.life },
  ipCountChip: {
    minHeight: 34,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.sheetSubtle,
  },
  ipCountText: { color: colors.inkSoft, fontFamily: typography.mono, fontSize: 11, fontWeight: '700', ...TABULAR_NUMS },
  manualButton: {
    minHeight: 34,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderColor: colors.lifeLine,
    borderRadius: radius.md,
    backgroundColor: colors.lifeLight,
  },
  manualText: { color: colors.life, fontSize: 12, fontWeight: '700' },
  sectionHeader: { marginTop: spacing.lg, marginBottom: spacing.xs, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sectionLabel: { color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, letterSpacing: 1 },
  listCard: { overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: radius.lg, backgroundColor: colors.sheet },
  emptyBox: { paddingVertical: spacing.xl, paddingHorizontal: spacing.md, alignItems: 'center' },
  emptyText: { color: colors.inkFaint, fontSize: 13 },
  peerRow: {
    minHeight: 62,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  peerRowLast: { borderBottomWidth: 0 },
  peerRowSelected: { backgroundColor: colors.lifeLight },
  peerRowSplit: { paddingVertical: 0 },
  peerRowMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'stretch',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
  },
  peerIcon: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: colors.sheetSubtle },
  peerIconOn: { backgroundColor: colors.life },
  peerCopy: { flex: 1, minWidth: 0 },
  peerNameLine: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  peerName: { color: colors.ink, fontSize: 14, fontWeight: '600' },
  peerMeta: { marginTop: 2, color: colors.inkFaint, fontFamily: typography.mono, fontSize: 11, ...TABULAR_NUMS },
  unreadBadge: { minWidth: 20, height: 20, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: colors.danger },
  unreadText: { color: colors.onLife, fontSize: 11, fontWeight: '700', ...TABULAR_NUMS },
  stateChip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12, backgroundColor: colors.sheetSubtle },
  stateChipOn: { backgroundColor: colors.lifeLight },
  stateText: { color: colors.inkSoft, fontSize: 11, fontWeight: '700' },
  stateTextOn: { color: colors.life },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.72 },
}));
