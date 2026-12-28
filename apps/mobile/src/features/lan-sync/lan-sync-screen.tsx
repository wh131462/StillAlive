import { useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, spacing } from '@still-alive/tokens';
import { useLanSync } from '../../application/lan-sync/lan-sync-provider';
import { isDesktopShell } from '../../infrastructure/platform/desktop/desktop-bridge';
import { DesktopSplitPane } from '../../application/components/desktop-split-pane';
import { ToolPageHeader } from '../../shared/components/tool-page-header';
import { feedback } from '../../shared/feedback';
import { createThemedStyles } from '../../shared/theme/app-theme';
import { LanPeerSidebar } from './lan-peer-sidebar';
import { LanChatPane } from './lan-chat-pane';
import { LanShareItemSheet, LanSyncScopeSheet, ManualConnectDialog } from './lan-sync-sheets';

export default function LanSyncScreen() {
  const router = useRouter();
  const desktop = isDesktopShell();
  const {
    activePeerId,
    connectToPeer,
    sendSingleItem,
    setActivePeerId,
    startModuleSync,
  } = useLanSync();

  const [manualOpen, setManualOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const handleManualConnect = async (host: string, port: number) => {
    try {
      await connectToPeer(host, port);
    } catch (cause) {
      feedback.alert('连接失败', cause instanceof Error ? cause.message : '请检查 IP 和端口');
      throw cause;
    }
  };

  const handleStartSync = (
    scopes: Parameters<typeof startModuleSync>[1],
    mode: Parameters<typeof startModuleSync>[2],
  ) => {
    if (!activePeerId) return;
    void startModuleSync(activePeerId, scopes, mode).catch((cause: unknown) => {
      feedback.alert('同步失败', cause instanceof Error ? cause.message : '请稍后重试');
    });
  };

  const handleSendShare = (item: Parameters<typeof sendSingleItem>[1]) => {
    if (!activePeerId) return;
    void sendSingleItem(activePeerId, item).catch((cause: unknown) => {
      feedback.alert('发送失败', cause instanceof Error ? cause.message : '请稍后重试');
    });
  };

  const sidebar = (
    <View style={desktop ? styles.desktopSidebar : styles.flex}>
      <LanPeerSidebar
        onOpenManualConnect={() => setManualOpen(true)}
        onSelectPeer={(id) => setActivePeerId(id)}
        selectedPeerId={activePeerId}
      />
    </View>
  );

  const detail = activePeerId ? (
    <LanChatPane
      onBack={desktop ? undefined : () => setActivePeerId(null)}
      onOpenSharePicker={() => setShareOpen(true)}
      onOpenSyncSheet={() => setSyncOpen(true)}
      peerDeviceId={activePeerId}
    />
  ) : (
    <View style={styles.placeholder}>
      <SymbolView name={{ android: 'devices', ios: 'laptopcomputer.and.iphone', web: 'devices' }} size={34} tintColor={colors.inkFaint} type="hierarchical" />
      <Text style={styles.placeholderText}>选择或连接一台局域网设备</Text>
    </View>
  );

  return (
    <SafeAreaView edges={!desktop && activePeerId ? ['top'] : undefined} style={styles.safeArea}>
      {desktop ? (
        <View style={styles.flex}>
          <ToolPageHeader onBack={() => router.back()} title="互联" />
          <DesktopSplitPane sidebar={sidebar}>
            {detail}
          </DesktopSplitPane>
        </View>
      ) : activePeerId ? (
        detail
      ) : (
        <View style={styles.flex}>
          <ToolPageHeader onBack={() => router.back()} title="互联" />
          {sidebar}
        </View>
      )}
      <ManualConnectDialog onClose={() => setManualOpen(false)} onConnect={handleManualConnect} open={manualOpen} />
      <LanSyncScopeSheet onClose={() => setSyncOpen(false)} onConfirm={handleStartSync} open={syncOpen} />
      <LanShareItemSheet onClose={() => setShareOpen(false)} onSelect={handleSendShare} open={shareOpen} />
    </SafeAreaView>
  );
}

const styles = createThemedStyles(() => ({
  safeArea: { flex: 1, backgroundColor: colors.paper },
  flex: { flex: 1 },
  desktopSidebar: { width: 320, flex: 1, borderRightWidth: 1, borderRightColor: colors.line },
  placeholder: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, backgroundColor: colors.paper },
  placeholderText: { color: colors.inkFaint, fontSize: 13 },
}));
