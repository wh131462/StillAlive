import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { PropsWithChildren } from 'react';
import { AppState, Pressable, Text, View } from 'react-native';
import { useSerializedSQLiteDatabase } from '../../infrastructure/database/use-serialized-sqlite';
import { Directory, File, Paths } from 'expo-file-system';
import * as DocumentPicker from 'expo-document-picker';
import { colors, radius, spacing, typography } from '@still-alive/tokens';
import type {
  Book,
  LanDiscoveredPeer,
  LanMessageRecord,
  LanNodeInfo,
  LanPeerRecord,
  LanSessionInfo,
  LanSyncScope,
  LanTransportEvent,
  Media,
  MusicTrack,
  Person,
  Post,
} from '@still-alive/types';
import { SQLiteStillAliveRepository } from '../../infrastructure/database/sqlite-repository';
import { useAppState } from '../state/app-state';
import { useKnowledge } from '../knowledge/knowledge-provider';
import { isDesktopShell, requireDesktopBridge } from '../../infrastructure/platform/desktop/desktop-bridge';
import { feedback } from '../../shared/feedback';
import { FeedbackDialog } from '../../shared/components/feedback-dialog';
import { createThemedStyles, TABULAR_NUMS } from '../../shared/theme/app-theme';
import { getCurrentAppVersion } from '../../features/system/app-version';
import {
  createLanTransferId,
  createLanTransportAdapter,
  currentLanPlatform,
  defaultDeviceName,
  loadOrCreateLanIdentity,
} from '../../features/lan-sync/lan-transport';
import { reportLanError } from '../../features/lan-sync/lan-errors';
import {
  parseLanAppMessage,
  serializeLanAppMessage,
  type LanMediaManifestItem,
  type LanShareItemBundle,
  type LanSyncMode,
} from '../../features/lan-sync/lan-protocol';
import {
  buildSingleBookShareBundle,
  buildSingleMusicShareBundle,
  buildSinglePersonShareBundle,
  buildSinglePhotoShareBundle,
  buildSinglePostShareBundle,
  filterSnapshotByScopes,
  findMissingMediaIds,
  LAN_SYNC_SCOPES,
  mergeScopedBackupSnapshot,
  prepareSingleItemImport,
} from '../../features/lan-sync/lan-sync-merge';
import { importLanFileToModule, inferMimeTypeFromName, materializeReceivedLanMedia } from '../../features/lan-sync/lan-file-importer';
import type { BackupSnapshot } from '../../infrastructure/database/database-models';

export interface LanTransferProgress {
  transferId: string;
  peerDeviceId: string;
  direction: 'incoming' | 'outgoing';
  bytesDone: number;
  bytesTotal: number;
  fileName?: string;
}

interface PendingIncomingSync {
  syncId: string;
  sessionId: string;
  peerDeviceId: string;
  peerDeviceName: string;
  scopes: LanSyncScope[];
  mode: LanSyncMode;
  counts: Record<string, number>;
}

interface OutgoingSyncContext {
  syncId: string;
  sessionId: string;
  peerDeviceId: string;
  scopes: LanSyncScope[];
  mode: LanSyncMode;
  phase: 1 | 2;
  snapshot: BackupSnapshot;
  mediaManifest: LanMediaManifestItem[];
  sourceLocalPaths: Record<string, string>;
  messageId: string;
}

interface IncomingSyncContext {
  syncId: string;
  sessionId: string;
  peerDeviceId: string;
  scopes: LanSyncScope[];
  mode: LanSyncMode;
  phase: 1 | 2;
  snapshot: BackupSnapshot | null;
  mediaManifest: LanMediaManifestItem[];
  missingMediaIds: Set<string>;
  receivedMediaUriById: Map<string, string>;
  messageId: string;
  applying: boolean;
}

interface PendingShareImport {
  messageId: string;
  sessionId: string;
  peerDeviceId: string;
  bundle: LanShareItemBundle;
  neededMediaIds: Set<string>;
  receivedMediaUriById: Map<string, string>;
}

export interface LanOutgoingFileInput {
  uri: string;
  name: string;
  mimeType: string;
  size?: number;
}

export interface LanSyncContextValue {
  available: boolean;
  running: boolean;
  busy: boolean;
  nodeInfo: LanNodeInfo | null;
  deviceName: string;
  discoveredPeers: LanDiscoveredPeer[];
  savedPeers: LanPeerRecord[];
  sessions: Record<string, LanSessionInfo>;
  activePeerId: string | null;
  messagesByPeer: Record<string, LanMessageRecord[]>;
  unreadByPeer: Record<string, number>;
  transfers: Record<string, LanTransferProgress>;
  setActivePeerId(peerDeviceId: string | null): void;
  setDeviceName(name: string): Promise<void>;
  startService(): Promise<void>;
  stopService(): Promise<void>;
  refreshDiscovery(): Promise<void>;
  refreshServiceState(): Promise<void>;
  connectToPeer(host: string, port: number): Promise<void>;
  disconnectPeer(peerDeviceId: string): Promise<void>;
  toggleTrustPeer(peerDeviceId: string, trusted: boolean): Promise<void>;
  deletePeerHistory(peerDeviceId: string): Promise<void>;
  sendTextMessage(peerDeviceId: string, text: string): Promise<void>;
  sendFiles(peerDeviceId: string, files: LanOutgoingFileInput[]): Promise<void>;
  sendPickedFiles(peerDeviceId: string): Promise<void>;
  cancelTransfer(peerDeviceId: string, transferId: string): Promise<void>;
  sendSingleItem(
    peerDeviceId: string,
    item:
      | { kind: 'post'; data: Post }
      | { kind: 'person'; data: Person }
      | { kind: 'book'; data: Book }
      | { kind: 'music'; data: MusicTrack }
      | { kind: 'photo'; data: Media },
  ): Promise<void>;
  importSharedItem(message: LanMessageRecord): Promise<void>;
  startModuleSync(peerDeviceId: string, scopes: LanSyncScope[], mode?: LanSyncMode): Promise<void>;
  importReceivedFile(message: LanMessageRecord, target: 'album' | 'post' | 'book' | 'music' | 'backup'): Promise<string>;
}

const DEVICE_NAME_SETTING_KEY = 'lan_device_name';
const LanSyncContext = createContext<LanSyncContextValue | null>(null);

function createMsgId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function readJsonFileSync(uri: string): string {
  return new File(uri).textSync();
}

function writeTempJsonFile(name: string, content: string): { uri: string; cleanup: () => void } {
  const dir = new Directory(Paths.cache, 'lan-sync-temp');
  dir.create({ idempotent: true, intermediates: true });
  const file = new File(dir, name);
  if (file.exists) file.delete();
  file.create();
  file.write(content);
  return {
    uri: file.uri,
    cleanup: () => {
      try { if (file.exists) file.delete(); } catch { /* ignore */ }
    },
  };
}

function deleteFileBestEffort(uri: string | null | undefined): void {
  if (!uri) return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch { /* ignore */ }
}

function scopeLabelSummary(scopes: LanSyncScope[]): string {
  return scopes
    .map((id) => LAN_SYNC_SCOPES.find((item) => item.id === id)?.label ?? id)
    .join('、');
}

export function LanSyncProvider({ children }: PropsWithChildren) {
  const database = useSerializedSQLiteDatabase();
  const repository = useMemo(() => new SQLiteStillAliveRepository(database), [database]);
  const appState = useAppState();
  const knowledge = useKnowledge();
  const adapter = useMemo(() => createLanTransportAdapter(), []);

  const [nodeInfo, setNodeInfo] = useState<LanNodeInfo | null>(null);
  const [deviceName, setDeviceNameState] = useState<string>(() => defaultDeviceName(appState.preferences.nickname || appState.preferences.profileName));
  const [busy, setBusy] = useState(false);
  const [discoveredPeers, setDiscoveredPeers] = useState<LanDiscoveredPeer[]>([]);
  const [savedPeers, setSavedPeers] = useState<LanPeerRecord[]>([]);
  const [sessions, setSessions] = useState<Record<string, LanSessionInfo>>({});
  const [activePeerId, setActivePeerIdState] = useState<string | null>(null);
  const [messagesByPeer, setMessagesByPeer] = useState<Record<string, LanMessageRecord[]>>({});
  const [unreadByPeer, setUnreadByPeer] = useState<Record<string, number>>({});
  const [transfers, setTransfers] = useState<Record<string, LanTransferProgress>>({});

  const [pairingSession, setPairingSession] = useState<LanSessionInfo | null>(null);
  const [pairingTrustChecked, setPairingTrustChecked] = useState(true);
  const [pendingIncomingSync, setPendingIncomingSync] = useState<PendingIncomingSync | null>(null);

  const activePeerIdRef = useRef<string | null>(null);
  const nodeInfoRef = useRef<LanNodeInfo | null>(null);
  const sessionsRef = useRef<Record<string, LanSessionInfo>>({});
  const savedPeersRef = useRef<LanPeerRecord[]>([]);
  const transferMessageIdRef = useRef<Map<string, string>>(new Map());
  const outgoingSyncRef = useRef<Map<string, OutgoingSyncContext>>(new Map());
  const incomingSyncRef = useRef<Map<string, IncomingSyncContext>>(new Map());
  const pendingShareImportRef = useRef<Map<string, PendingShareImport>>(new Map());
  const mediaTransferMetaRef = useRef<Map<string, { purpose: 'sync_snapshot' | 'sync_media' | 'share_media'; id: string; mediaId?: string }>>(new Map());
  const serviceStateVersionRef = useRef(0);

  useEffect(() => { activePeerIdRef.current = activePeerId; }, [activePeerId]);
  useEffect(() => { nodeInfoRef.current = nodeInfo; }, [nodeInfo]);
  useEffect(() => { sessionsRef.current = sessions; }, [sessions]);
  useEffect(() => { savedPeersRef.current = savedPeers; }, [savedPeers]);

  const setActivePeerId = useCallback((peerDeviceId: string | null) => {
    setActivePeerIdState(peerDeviceId);
    if (peerDeviceId) {
      setUnreadByPeer((current) => {
        if (!current[peerDeviceId]) return current;
        const next = { ...current };
        delete next[peerDeviceId];
        return next;
      });
      void repository.listLanMessages(peerDeviceId).then((rows) => {
        setMessagesByPeer((current) => ({ ...current, [peerDeviceId]: rows }));
      }).catch(() => undefined);
    }
  }, [repository]);

  const syncServiceState = useCallback(async () => {
    if (!adapter) return;
    const version = serviceStateVersionRef.current;
    try {
      const [info, liveSessions] = await Promise.all([adapter.getNodeInfo(), adapter.getSessions()]);
      // 探测期间若已收到新的连接事件，以事件为准，避免旧快照覆盖实时状态。
      if (serviceStateVersionRef.current !== version) return;
      if (info) setNodeInfo(info);
      const nextSessions: Record<string, LanSessionInfo> = {};
      for (const session of liveSessions) nextSessions[session.peerDeviceId] = session;
      setSessions(nextSessions);
      setPairingSession(liveSessions.find((session) => session.state === 'pairing_incoming' || session.state === 'pairing_outgoing') ?? null);
    } catch {
      // 状态探测失败时保留当前界面状态。
    }
  }, [adapter]);

  const buildTrustedMap = useCallback((peers: LanPeerRecord[]): Record<string, string> => {
    const map: Record<string, string> = {};
    for (const peer of peers) {
      if (peer.trusted && peer.fingerprint) map[peer.deviceId] = peer.fingerprint;
    }
    return map;
  }, []);

  const refreshSavedPeers = useCallback(async () => {
    const peers = await repository.listLanPeers();
    setSavedPeers(peers);
    if (adapter) {
      await adapter.setTrustedDevices(buildTrustedMap(peers)).catch(() => undefined);
    }
    return peers;
  }, [adapter, buildTrustedMap, repository]);

  useEffect(() => {
    if (!appState.ready) return;
    void refreshSavedPeers().catch(() => undefined);
    void repository.getLanSetting(DEVICE_NAME_SETTING_KEY).then((stored) => {
      if (stored && stored.trim()) {
        setDeviceNameState(stored.trim());
      } else {
        setDeviceNameState(defaultDeviceName(appState.preferences.nickname || appState.preferences.profileName));
      }
    }).catch(() => undefined);
  }, [appState.preferences.nickname, appState.preferences.profileName, appState.ready, refreshSavedPeers, repository]);

  const ensurePeerRecord = useCallback(async (info: {
    deviceId: string;
    deviceName: string;
    platform: LanPeerRecord['platform'];
    fingerprint?: string;
    host?: string | null;
    port?: number | null;
    trusted?: boolean;
  }) => {
    const existing = savedPeersRef.current.find((p) => p.deviceId === info.deviceId);
    const now = new Date().toISOString();
    const record: LanPeerRecord = {
      deviceId: info.deviceId,
      deviceName: info.deviceName || existing?.deviceName || '仍在设备',
      platform: info.platform || existing?.platform || 'unknown',
      fingerprint: info.fingerprint || existing?.fingerprint || '',
      lastHost: info.host ?? existing?.lastHost ?? null,
      lastPort: info.port ?? existing?.lastPort ?? null,
      trusted: info.trusted ?? existing?.trusted ?? false,
      lastSeenAt: now,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    await repository.upsertLanPeer(record);
    await refreshSavedPeers();
  }, [refreshSavedPeers, repository]);

  const appendMessage = useCallback(async (message: LanMessageRecord) => {
    await repository.saveLanMessage(message);
    setMessagesByPeer((current) => {
      const existing = current[message.peerDeviceId] ?? [];
      if (existing.some((item) => item.id === message.id)) {
        return {
          ...current,
          [message.peerDeviceId]: existing.map((item) => (item.id === message.id ? message : item)),
        };
      }
      return {
        ...current,
        [message.peerDeviceId]: [...existing, message],
      };
    });
    if (message.direction === 'incoming' && activePeerIdRef.current !== message.peerDeviceId) {
      setUnreadByPeer((current) => ({
        ...current,
        [message.peerDeviceId]: (current[message.peerDeviceId] ?? 0) + 1,
      }));
    }
  }, [repository]);

  const patchMessage = useCallback(async (
    peerDeviceId: string,
    id: string,
    changes: Partial<Pick<LanMessageRecord, 'status' | 'textContent' | 'payloadJson' | 'fileName' | 'fileUri' | 'fileMimeType' | 'fileSizeBytes' | 'fileSha256'>>,
  ) => {
    const updatedAt = new Date().toISOString();
    await repository.updateLanMessage(id, { ...changes, updatedAt });
    setMessagesByPeer((current) => {
      const rows = current[peerDeviceId];
      if (!rows) return current;
      return {
        ...current,
        [peerDeviceId]: rows.map((row) => (row.id === id ? { ...row, ...changes, updatedAt } : row)),
      };
    });
  }, [repository]);

  const requireConnectedSession = useCallback((peerDeviceId: string): LanSessionInfo => {
    const session = sessionsRef.current[peerDeviceId];
    if (!session || session.state !== 'connected') {
      throw new Error('请先连接到该设备');
    }
    return session;
  }, []);

  const sendSyncSnapshotPhase = useCallback(async (ctx: OutgoingSyncContext) => {
    if (!adapter) return;
    const payloadJson = JSON.stringify({
      snapshot: ctx.snapshot,
      mediaManifest: ctx.mediaManifest,
    });
    const temp = writeTempJsonFile(`${ctx.syncId}-p${ctx.phase}.json`, payloadJson);
    const transferId = createLanTransferId();
    mediaTransferMetaRef.current.set(transferId, { purpose: 'sync_snapshot', id: ctx.syncId });
    await adapter.sendJson(ctx.sessionId, serializeLanAppMessage({
      type: 'sync_snapshot_meta',
      syncId: ctx.syncId,
      scopes: ctx.scopes,
      mode: ctx.mode,
      phase: ctx.phase,
      transferId,
      mediaCount: ctx.mediaManifest.length,
    }));
    try {
      await adapter.sendFile({
        sessionId: ctx.sessionId,
        transferId,
        fileUri: temp.uri,
        fileName: `sync-${ctx.syncId}-p${ctx.phase}.json`,
        mimeType: 'application/json',
        purpose: 'sync_media',
        metaJson: JSON.stringify({ kind: 'sync_snapshot', syncId: ctx.syncId }),
      });
    } finally {
      temp.cleanup();
    }
  }, [adapter]);

  const finalizeIncomingSync = useCallback(async (ctx: IncomingSyncContext) => {
    if (ctx.applying || !ctx.snapshot) return;
    ctx.applying = true;
    const createdPermanentUris: string[] = [];
    const tempUrisToDelete = [...ctx.receivedMediaUriById.values()].filter((uri) => uri.includes('lan-sync-temp'));
    try {
      const permanentMediaUriById = new Map<string, string>();
      for (const [mediaId, tempUri] of ctx.receivedMediaUriById.entries()) {
        if (!tempUri.includes('lan-sync-temp')) {
          permanentMediaUriById.set(mediaId, tempUri);
          continue;
        }
        const manifestItem = ctx.mediaManifest.find((m) => m.mediaId === mediaId);
        const portablePath = manifestItem?.portablePath ?? `media/${mediaId}.bin`;
        const persisted = await materializeReceivedLanMedia(tempUri, portablePath);
        permanentMediaUriById.set(mediaId, persisted.uri);
        if (persisted.created) createdPermanentUris.push(persisted.uri);
      }

      const current = await appState.createBackupSnapshot();
      const merged = mergeScopedBackupSnapshot(current, ctx.snapshot, ctx.scopes, permanentMediaUriById);
      await appState.restoreBackupSnapshot(merged);
      if (ctx.scopes.includes('memory')) {
        await knowledge.refreshMemories().catch(() => undefined);
      }

      // Bidirectional phase 1 complete -> automatically push merged snapshot back as phase 2.
      if (ctx.mode === 'bidirectional' && ctx.phase === 1 && adapter) {
        const session = sessionsRef.current[ctx.peerDeviceId];
        if (session && session.state === 'connected') {
          const updatedFiltered = filterSnapshotByScopes(merged, ctx.scopes);
          const replySyncId = `${ctx.syncId}_p2`;
          const replyCtx: OutgoingSyncContext = {
            syncId: replySyncId,
            sessionId: session.sessionId,
            peerDeviceId: ctx.peerDeviceId,
            scopes: ctx.scopes,
            mode: 'bidirectional',
            phase: 2,
            snapshot: updatedFiltered.snapshot,
            mediaManifest: updatedFiltered.mediaManifest,
            sourceLocalPaths: updatedFiltered.sourceLocalPaths,
            messageId: ctx.messageId,
          };
          outgoingSyncRef.current.set(replySyncId, replyCtx);
          await patchMessage(ctx.peerDeviceId, ctx.messageId, {
            textContent: `已合并对方内容，正在回传增量数据（${scopeLabelSummary(ctx.scopes)}）…`,
          });
          await sendSyncSnapshotPhase(replyCtx);
          return;
        }
      }

      const modeLabel = ctx.mode === 'bidirectional' ? '双向同步完成' : ctx.mode === 'pull' ? '拉取同步完成' : '同步完成';
      const summary = `${modeLabel}：${scopeLabelSummary(ctx.scopes)}`;
      await patchMessage(ctx.peerDeviceId, ctx.messageId, { status: 'received', textContent: summary });
      const session = sessionsRef.current[ctx.peerDeviceId];
      if (session && adapter) {
        await adapter.sendJson(session.sessionId, serializeLanAppMessage({
          type: 'sync_complete',
          syncId: ctx.syncId,
          summary,
        })).catch(() => undefined);
      }
      feedback.notice(summary);
    } catch (cause) {
      for (const uri of createdPermanentUris) {
        deleteFileBestEffort(uri);
      }
      const reason = reportLanError('lan.sync.apply.failed', cause, '请稍后重试。');
      await patchMessage(ctx.peerDeviceId, ctx.messageId, { status: 'failed', textContent: `同步失败：${reason}` });
      const session = sessionsRef.current[ctx.peerDeviceId];
      if (session && adapter) {
        await adapter.sendJson(session.sessionId, serializeLanAppMessage({
          type: 'sync_error',
          syncId: ctx.syncId,
          reason,
        })).catch(() => undefined);
      }
    } finally {
      for (const uri of tempUrisToDelete) {
        deleteFileBestEffort(uri);
      }
      incomingSyncRef.current.delete(ctx.syncId);
    }
  }, [adapter, appState, knowledge, patchMessage, sendSyncSnapshotPhase]);

  const performShareItemImport = useCallback(async (
    bundle: LanShareItemBundle,
    receivedMediaUriById: Map<string, string>,
    peerDeviceId: string,
    messageId: string,
  ) => {
    const permanentMediaUriById = new Map<string, string>();
    const createdPermanentUris: string[] = [];
    const tempUrisToDelete = [...receivedMediaUriById.values()].filter((uri) => uri.includes('lan-sync-temp'));
    try {
      for (const [mediaId, tempUri] of receivedMediaUriById.entries()) {
        if (!tempUri.includes('lan-sync-temp')) {
          permanentMediaUriById.set(mediaId, tempUri);
          continue;
        }
        const manifestItem = bundle.mediaManifest.find((m) => m.mediaId === mediaId);
        const portablePath = manifestItem?.portablePath ?? `media/${mediaId}.bin`;
        const persisted = await materializeReceivedLanMedia(tempUri, portablePath);
        permanentMediaUriById.set(mediaId, persisted.uri);
        if (persisted.created) createdPermanentUris.push(persisted.uri);
      }
      const prepared = prepareSingleItemImport(bundle, permanentMediaUriById);
      for (const item of prepared.media) {
        await appState.saveMedia(item);
      }
      for (const post of prepared.posts) {
        await appState.savePost(post.bodyMarkdown, [], post.dayKey, post.locationName);
      }
      for (const person of prepared.people) {
        const created = await appState.createPerson(person.name);
        await appState.updatePerson(created.id, {
          name: person.name,
          nickname: person.nickname,
          bio: person.bio,
          avatarMediaId: person.avatarMediaId,
          gender: person.gender,
          relationToMe: person.relationToMe,
          impression: person.impression,
          birthday: person.birthday,
          contacts: person.contacts,
          customFields: person.customFields,
          importantDates: person.importantDates,
          privacyMode: person.privacyMode,
        });
      }
      for (const book of prepared.books) {
        await appState.createBook(book);
      }
      for (const track of prepared.musicTracks) {
        await appState.createMusicTrack(track);
      }
      if (bundle.kind === 'photo' && prepared.media.length > 0) {
        const existingAlbum = appState.albums.find((a) => a.personId === null && a.name === '局域网接收');
        const album = existingAlbum ?? await appState.createAlbum(null, '局域网接收');
        for (const media of prepared.media) {
          await appState.addPhotoToAlbum(album.id, media);
        }
      }
      await patchMessage(peerDeviceId, messageId, { status: 'imported' });
      feedback.notice(`已导入：${bundle.title}`);
    } catch (cause) {
      for (const uri of createdPermanentUris) {
        deleteFileBestEffort(uri);
      }
      throw cause;
    } finally {
      for (const uri of tempUrisToDelete) {
        deleteFileBestEffort(uri);
      }
    }
  }, [appState, patchMessage]);

  const handleAppJson = useCallback(async (sessionId: string, peerDeviceId: string, raw: string) => {
    const msg = parseLanAppMessage(raw);
    if (!msg || !adapter) return;

    switch (msg.type) {
      case 'chat_text': {
        await appendMessage({
          id: msg.id,
          peerDeviceId,
          direction: 'incoming',
          kind: 'text',
          status: 'received',
          textContent: msg.text,
          payloadJson: null,
          fileName: null,
          fileUri: null,
          fileMimeType: null,
          fileSizeBytes: null,
          fileSha256: null,
          createdAt: msg.createdAt,
          updatedAt: new Date().toISOString(),
        });
        await adapter.sendJson(sessionId, serializeLanAppMessage({ type: 'chat_ack', id: msg.id })).catch(() => undefined);
        break;
      }
      case 'chat_ack': {
        await patchMessage(peerDeviceId, msg.id, { status: 'sent' }).catch(() => undefined);
        break;
      }
      case 'share_item': {
        await appendMessage({
          id: msg.id,
          peerDeviceId,
          direction: 'incoming',
          kind: 'share_item',
          status: 'received',
          textContent: msg.bundle.title,
          payloadJson: JSON.stringify(msg.bundle),
          fileName: null,
          fileUri: null,
          fileMimeType: null,
          fileSizeBytes: null,
          fileSha256: null,
          createdAt: msg.createdAt,
          updatedAt: new Date().toISOString(),
        });
        break;
      }
      case 'sync_offer': {
        const peer = savedPeersRef.current.find((p) => p.deviceId === peerDeviceId);
        setPendingIncomingSync({
          syncId: msg.syncId,
          sessionId,
          peerDeviceId,
          peerDeviceName: sessionsRef.current[peerDeviceId]?.peerDeviceName ?? peer?.deviceName ?? '对端设备',
          scopes: msg.scopes,
          mode: msg.mode ?? 'push',
          counts: msg.counts,
        });
        break;
      }
      case 'sync_accept': {
        const ctx = outgoingSyncRef.current.get(msg.syncId);
        if (!ctx) return;
        if (!msg.accepted) {
          outgoingSyncRef.current.delete(msg.syncId);
          await patchMessage(peerDeviceId, ctx.messageId, { status: 'cancelled', textContent: msg.reason || '对方拒绝了同步' });
          return;
        }
        if (ctx.mode === 'pull') {
          await patchMessage(peerDeviceId, ctx.messageId, { textContent: `等待对方发送数据（${scopeLabelSummary(ctx.scopes)}）…` });
          return;
        }
        try {
          await sendSyncSnapshotPhase(ctx);
          await patchMessage(peerDeviceId, ctx.messageId, { textContent: `已发送同步索引，等待对方校验媒体…` });
        } catch (cause) {
          const reason = reportLanError('lan.sync.snapshot.send.failed', cause, '请稍后重试。');
          outgoingSyncRef.current.delete(msg.syncId);
          await patchMessage(peerDeviceId, ctx.messageId, { status: 'failed', textContent: `同步失败：${reason}` });
        }
        break;
      }
      case 'sync_snapshot_meta': {
        const baseSyncId = msg.syncId.replace(/_(p2|pull)$/, '');
        const origin = msg.phase === 2 && baseSyncId !== msg.syncId
          ? outgoingSyncRef.current.get(baseSyncId)
          : undefined;
        if (origin) {
          outgoingSyncRef.current.delete(baseSyncId);
          incomingSyncRef.current.set(msg.syncId, {
            syncId: msg.syncId,
            sessionId,
            peerDeviceId,
            scopes: msg.scopes,
            mode: msg.mode ?? 'push',
            phase: msg.phase ?? 2,
            snapshot: null,
            mediaManifest: [],
            missingMediaIds: new Set(),
            receivedMediaUriById: new Map(),
            messageId: origin.messageId,
            applying: false,
          });
          await patchMessage(peerDeviceId, origin.messageId, {
            status: 'receiving',
            textContent: `正在接收对方增量数据（${scopeLabelSummary(msg.scopes)}）…`,
          });
          break;
        }
        const messageId = createMsgId('sync_in');
        const now = new Date().toISOString();
        incomingSyncRef.current.set(msg.syncId, {
          syncId: msg.syncId,
          sessionId,
          peerDeviceId,
          scopes: msg.scopes,
          mode: msg.mode ?? 'push',
          phase: msg.phase ?? 1,
          snapshot: null,
          mediaManifest: [],
          missingMediaIds: new Set(),
          receivedMediaUriById: new Map(),
          messageId,
          applying: false,
        });
        await appendMessage({
          id: messageId,
          peerDeviceId,
          direction: 'incoming',
          kind: 'sync',
          status: 'receiving',
          textContent: `正在接收同步数据（${scopeLabelSummary(msg.scopes)}）…`,
          payloadJson: JSON.stringify({ syncId: msg.syncId, scopes: msg.scopes, mode: msg.mode ?? 'push', phase: msg.phase ?? 1 }),
          fileName: null,
          fileUri: null,
          fileMimeType: null,
          fileSizeBytes: null,
          fileSha256: null,
          createdAt: now,
          updatedAt: now,
        });
        break;
      }
      case 'sync_media_request': {
        const ctx = outgoingSyncRef.current.get(msg.syncId);
        if (ctx) {
          try {
            for (const mediaId of msg.mediaIds) {
              const sourceUri = ctx.sourceLocalPaths[mediaId];
              const manifestItem = ctx.mediaManifest.find((m) => m.mediaId === mediaId);
              if (!sourceUri || !manifestItem) continue;
              const transferId = createLanTransferId();
              await adapter.sendFile({
                sessionId: ctx.sessionId,
                transferId,
                fileUri: sourceUri,
                fileName: manifestItem.fileName,
                mimeType: manifestItem.mimeType,
                purpose: 'sync_media',
                metaJson: JSON.stringify({ kind: 'sync_media', syncId: ctx.syncId, mediaId }),
              });
            }
          } catch (cause) {
            const reason = reportLanError('lan.sync.media.send.failed', cause, '请稍后重试。');
            outgoingSyncRef.current.delete(msg.syncId);
            await patchMessage(peerDeviceId, ctx.messageId, { status: 'failed', textContent: `同步失败：${reason}` });
          }
          return;
        }
        // Also handle single-item share media pull requests!
        const allMediaById = new Map(appState.media.map((m) => [m.id, m]));
        for (const mediaId of msg.mediaIds) {
          const item = allMediaById.get(mediaId);
          if (!item) continue;
          const transferId = createLanTransferId();
          const fileName = item.originalName || `${item.id}.${item.mimeType.split('/')[1] || 'bin'}`;
          await adapter.sendFile({
            sessionId,
            transferId,
            fileUri: item.localPath,
            fileName,
            mimeType: item.mimeType || 'application/octet-stream',
            purpose: 'sync_media',
            metaJson: JSON.stringify({ kind: 'share_media', shareId: msg.syncId, mediaId }),
          }).catch(() => undefined);
        }
        break;
      }
      case 'sync_complete': {
        const ctx = outgoingSyncRef.current.get(msg.syncId);
        if (ctx) {
          outgoingSyncRef.current.delete(msg.syncId);
          await patchMessage(peerDeviceId, ctx.messageId, { status: 'sent', textContent: msg.summary });
          feedback.notice(msg.summary);
        }
        break;
      }
      case 'sync_error': {
        const ctx = outgoingSyncRef.current.get(msg.syncId);
        if (ctx) {
          outgoingSyncRef.current.delete(msg.syncId);
          await patchMessage(peerDeviceId, ctx.messageId, { status: 'failed', textContent: `同步失败：${msg.reason}` });
        }
        break;
      }
    }
  }, [adapter, appState.media, appendMessage, patchMessage, sendSyncSnapshotPhase]);

  const handleTransportEvent = useCallback(async (event: LanTransportEvent) => {
    switch (event.type) {
      case 'node_state':
        serviceStateVersionRef.current += 1;
        setNodeInfo(event.node);
        break;
      case 'peer_discovered':
        setDiscoveredPeers((current) => {
          const filtered = current.filter((p) => p.deviceId !== event.peer.deviceId);
          return [...filtered, event.peer].sort((a, b) => a.deviceName.localeCompare(b.deviceName));
        });
        break;
      case 'peer_lost':
        setDiscoveredPeers((current) => current.filter((p) => p.deviceId !== event.deviceId));
        break;
      case 'session_state': {
        serviceStateVersionRef.current += 1;
        const s = event.session;
        setSessions((current) => ({ ...current, [s.peerDeviceId]: s }));
        await ensurePeerRecord({
          deviceId: s.peerDeviceId,
          deviceName: s.peerDeviceName,
          platform: s.peerPlatform,
          fingerprint: s.peerFingerprint,
          host: s.peerHost,
          port: s.peerPort,
          trusted: s.state === 'connected' ? s.trusted : undefined,
        });
        if (s.state === 'pairing_incoming' || s.state === 'pairing_outgoing') {
          setPairingTrustChecked(true);
          setPairingSession(s);
        } else if (s.state === 'connected') {
          setPairingSession((current) => (current?.sessionId === s.sessionId ? null : current));
          if (!activePeerIdRef.current) setActivePeerId(s.peerDeviceId);
          feedback.notice(`已加密连接：${s.peerDeviceName}`);
        }
        break;
      }
      case 'session_closed': {
        serviceStateVersionRef.current += 1;
        if (event.peerDeviceId) {
          setSessions((current) => {
            const existing = current[event.peerDeviceId!];
            if (!existing || existing.sessionId !== event.sessionId) return current;
            const next = { ...current };
            delete next[event.peerDeviceId!];
            return next;
          });
        }
        setPairingSession((current) => (current?.sessionId === event.sessionId ? null : current));
        setPendingIncomingSync((current) => (current?.sessionId === event.sessionId ? null : current));
        break;
      }
      case 'json_received':
        await handleAppJson(event.sessionId, event.peerDeviceId, event.payload);
        break;
      case 'file_started': {
        setTransfers((current) => ({
          ...current,
          [event.transferId]: {
            transferId: event.transferId,
            peerDeviceId: event.peerDeviceId,
            direction: event.direction,
            bytesDone: 0,
            bytesTotal: event.sizeBytes,
            fileName: event.fileName,
          },
        }));
        if (event.purpose === 'file') {
          const existingMsgId = transferMessageIdRef.current.get(event.transferId);
          if (existingMsgId && event.direction === 'outgoing') {
            await patchMessage(event.peerDeviceId, existingMsgId, {
              status: 'sending',
              fileName: event.fileName,
              fileMimeType: event.mimeType,
              fileSizeBytes: event.sizeBytes,
              fileSha256: event.sha256,
            });
          } else {
            const msgId = existingMsgId ?? createMsgId('file');
            transferMessageIdRef.current.set(event.transferId, msgId);
            const now = new Date().toISOString();
            await appendMessage({
              id: msgId,
              peerDeviceId: event.peerDeviceId,
              direction: event.direction,
              kind: 'file',
              status: event.direction === 'outgoing' ? 'sending' : 'receiving',
              textContent: event.fileName,
              payloadJson: null,
              fileName: event.fileName,
              fileUri: null,
              fileMimeType: event.mimeType,
              fileSizeBytes: event.sizeBytes,
              fileSha256: event.sha256,
              createdAt: now,
              updatedAt: now,
            });
          }
        }
        break;
      }
      case 'file_progress': {
        setTransfers((current) => ({
          ...current,
          [event.transferId]: {
            transferId: event.transferId,
            peerDeviceId: event.peerDeviceId,
            direction: event.direction,
            bytesDone: event.bytesDone,
            bytesTotal: event.bytesTotal,
            fileName: current[event.transferId]?.fileName,
          },
        }));
        break;
      }
      case 'file_sent': {
        setTransfers((current) => {
          const next = { ...current };
          delete next[event.transferId];
          return next;
        });
        const msgId = transferMessageIdRef.current.get(event.transferId);
        if (msgId) {
          transferMessageIdRef.current.delete(event.transferId);
          await patchMessage(event.peerDeviceId, msgId, {
            status: 'sent',
            fileSizeBytes: event.sizeBytes,
            fileSha256: event.sha256,
          });
        }
        break;
      }
      case 'file_received': {
        setTransfers((current) => {
          const next = { ...current };
          delete next[event.transferId];
          return next;
        });
        if (event.purpose === 'file') {
          const msgId = transferMessageIdRef.current.get(event.transferId);
          if (msgId) {
            transferMessageIdRef.current.delete(event.transferId);
            await patchMessage(event.peerDeviceId, msgId, {
              status: 'received',
              fileName: event.fileName,
              fileUri: event.localUri,
              fileMimeType: event.mimeType,
              fileSizeBytes: event.sizeBytes,
              fileSha256: event.sha256,
            });
          } else {
            const now = new Date().toISOString();
            await appendMessage({
              id: createMsgId('file'),
              peerDeviceId: event.peerDeviceId,
              direction: 'incoming',
              kind: 'file',
              status: 'received',
              textContent: event.fileName,
              payloadJson: null,
              fileName: event.fileName,
              fileUri: event.localUri,
              fileMimeType: event.mimeType,
              fileSizeBytes: event.sizeBytes,
              fileSha256: event.sha256,
              createdAt: now,
              updatedAt: now,
            });
          }
          feedback.notice(`已收到文件：${event.fileName}`);
          return;
        }
        // sync_media purpose: either sync snapshot JSON, sync media blob, or single-item share media blob
        let meta: { kind?: string; syncId?: string; shareId?: string; mediaId?: string } = {};
        if (event.metaJson) {
          try { meta = JSON.parse(event.metaJson) as typeof meta; } catch { /* ignore */ }
        }
        if (meta.kind === 'sync_snapshot' && meta.syncId) {
          const ctx = incomingSyncRef.current.get(meta.syncId);
          if (!ctx) { deleteFileBestEffort(event.localUri); return; }
          try {
            const rawText = readJsonFileSync(event.localUri);
            const parsed = JSON.parse(rawText) as { snapshot: BackupSnapshot; mediaManifest: LanMediaManifestItem[] };
            deleteFileBestEffort(event.localUri);
            ctx.snapshot = parsed.snapshot;
            ctx.mediaManifest = parsed.mediaManifest ?? [];
            const missing = findMissingMediaIds(appState.media, ctx.mediaManifest);
            ctx.missingMediaIds = new Set(missing);
            if (missing.length === 0) {
              await finalizeIncomingSync(ctx);
            } else if (adapter) {
              await patchMessage(ctx.peerDeviceId, ctx.messageId, { textContent: `正在接收 ${missing.length} 个媒体文件…` });
              await adapter.sendJson(ctx.sessionId, serializeLanAppMessage({
                type: 'sync_media_request',
                syncId: ctx.syncId,
                mediaIds: missing,
              }));
            }
          } catch (cause) {
            deleteFileBestEffort(event.localUri);
            const reason = reportLanError('lan.sync.snapshot.parse.failed', cause, '请稍后重试。');
            await patchMessage(ctx.peerDeviceId, ctx.messageId, { status: 'failed', textContent: `同步失败：${reason}` });
            incomingSyncRef.current.delete(meta.syncId);
          }
          return;
        }
        if (meta.kind === 'sync_media' && meta.syncId && meta.mediaId) {
          const ctx = incomingSyncRef.current.get(meta.syncId);
          if (!ctx) { deleteFileBestEffort(event.localUri); return; }
          ctx.receivedMediaUriById.set(meta.mediaId, event.localUri);
          ctx.missingMediaIds.delete(meta.mediaId);
          if (ctx.missingMediaIds.size === 0) {
            await finalizeIncomingSync(ctx);
          }
          return;
        }
        if (meta.kind === 'share_media' && meta.shareId && meta.mediaId) {
          const pending = pendingShareImportRef.current.get(meta.shareId);
          if (!pending) { deleteFileBestEffort(event.localUri); return; }
          pending.receivedMediaUriById.set(meta.mediaId, event.localUri);
          pending.neededMediaIds.delete(meta.mediaId);
          if (pending.neededMediaIds.size === 0) {
            pendingShareImportRef.current.delete(meta.shareId);
            await performShareItemImport(pending.bundle, pending.receivedMediaUriById, pending.peerDeviceId, pending.messageId)
              .catch((cause) => feedback.alert('导入失败', reportLanError('lan.share.import.failed', cause, '导入失败，请稍后重试。')));
          }
          return;
        }
        break;
      }
      case 'file_failed': {
        setTransfers((current) => {
          const next = { ...current };
          delete next[event.transferId];
          return next;
        });
        const msgId = transferMessageIdRef.current.get(event.transferId);
        if (msgId) {
          transferMessageIdRef.current.delete(event.transferId);
          await patchMessage(event.peerDeviceId, msgId, {
            status: event.reason.includes('取消') ? 'cancelled' : 'failed',
            textContent: event.reason,
          });
        }
        break;
      }
      case 'error':
        feedback.notice(reportLanError('lan.transport.error', event.message, '互联服务发生异常，请稍后重试。'));
        break;
    }
  }, [adapter, appState.media, appendMessage, ensurePeerRecord, finalizeIncomingSync, handleAppJson, patchMessage, performShareItemImport, setActivePeerId]);

  const handleTransportEventRef = useRef(handleTransportEvent);
  useEffect(() => { handleTransportEventRef.current = handleTransportEvent; }, [handleTransportEvent]);

  useEffect(() => {
    if (!adapter) return;
    const unsubscribe = adapter.onEvent((event) => {
      void handleTransportEventRef.current(event);
    });
    return unsubscribe;
  }, [adapter]);

  useEffect(() => {
    void syncServiceState();
  }, [syncServiceState]);

  useEffect(() => {
    if (!adapter) return;
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') return;
      void syncServiceState().then(() => {
        if (nodeInfoRef.current?.running) void adapter.refreshDiscovery().catch(() => undefined);
      });
    });
    return () => subscription.remove();
  }, [adapter, syncServiceState]);

  const startService = useCallback(async () => {
    if (!adapter) {
      feedback.alert('暂不支持', '当前运行环境缺少局域网通信模块，请重新构建原生应用或在桌面端使用。');
      return;
    }
    setBusy(true);
    try {
      const identity = await loadOrCreateLanIdentity(adapter);
      const peers = await refreshSavedPeers();
      const node = await adapter.start({
        deviceId: identity.deviceId,
        deviceName,
        platform: currentLanPlatform(),
        appVersion: getCurrentAppVersion().versionName,
        identityPrivateKeyBase64: identity.privateKeyBase64,
        identityPublicKeyBase64: identity.publicKeyBase64,
        trustedDevices: buildTrustedMap(peers),
      });
      setNodeInfo(node);
    } catch (cause) {
      feedback.alert('开启失败', reportLanError('lan.service.start.failed', cause, '无法开启互联服务，请稍后重试。'));
    } finally {
      setBusy(false);
    }
  }, [adapter, buildTrustedMap, deviceName, refreshSavedPeers]);

  const stopService = useCallback(async () => {
    if (!adapter) return;
    setBusy(true);
    try {
      await adapter.stop();
      setDiscoveredPeers([]);
      setSessions({});
    } finally {
      setBusy(false);
    }
  }, [adapter]);

  const setDeviceName = useCallback(async (name: string) => {
    const cleaned = name.trim().slice(0, 32);
    if (!cleaned) return;
    setDeviceNameState(cleaned);
    await repository.setLanSetting(DEVICE_NAME_SETTING_KEY, cleaned);
    if (nodeInfo?.running) {
      await startService();
    }
  }, [nodeInfo?.running, repository, startService]);

  const refreshDiscovery = useCallback(async () => {
    if (!adapter || !nodeInfo?.running) return;
    await adapter.refreshDiscovery();
  }, [adapter, nodeInfo?.running]);

  const connectToPeer = useCallback(async (host: string, port: number) => {
    if (!adapter) throw new Error('局域网模块不可用');
    if (!nodeInfo?.running) {
      await startService();
    }
    await adapter.connect(host, port);
  }, [adapter, nodeInfo?.running, startService]);

  const disconnectPeer = useCallback(async (peerDeviceId: string) => {
    const session = sessionsRef.current[peerDeviceId];
    if (!session || !adapter) return;
    await adapter.disconnect(session.sessionId);
  }, [adapter]);

  const toggleTrustPeer = useCallback(async (peerDeviceId: string, trusted: boolean) => {
    await repository.setLanPeerTrusted(peerDeviceId, trusted);
    const peers = await refreshSavedPeers();
    setSessions((current) => {
      const existing = current[peerDeviceId];
      if (!existing) return current;
      return { ...current, [peerDeviceId]: { ...existing, trusted } };
    });
    if (adapter) {
      await adapter.setTrustedDevices(buildTrustedMap(peers)).catch(() => undefined);
    }
  }, [adapter, buildTrustedMap, refreshSavedPeers, repository]);

  const deletePeerHistory = useCallback(async (peerDeviceId: string) => {
    await repository.clearLanPeerMessages(peerDeviceId);
    setMessagesByPeer((current) => ({ ...current, [peerDeviceId]: [] }));
  }, [repository]);

  const sendTextMessage = useCallback(async (peerDeviceId: string, text: string) => {
    const trimmed = text.trim();
    if (!trimmed || !adapter) return;
    const session = requireConnectedSession(peerDeviceId);
    const id = createMsgId('txt');
    const now = new Date().toISOString();
    await appendMessage({
      id,
      peerDeviceId,
      direction: 'outgoing',
      kind: 'text',
      status: 'sending',
      textContent: trimmed,
      payloadJson: null,
      fileName: null,
      fileUri: null,
      fileMimeType: null,
      fileSizeBytes: null,
      fileSha256: null,
      createdAt: now,
      updatedAt: now,
    });
    try {
      await adapter.sendJson(session.sessionId, serializeLanAppMessage({
        type: 'chat_text',
        id,
        text: trimmed,
        createdAt: now,
      }));
      await patchMessage(peerDeviceId, id, { status: 'sent' });
    } catch (cause) {
      await patchMessage(peerDeviceId, id, { status: 'failed' });
      throw cause;
    }
  }, [adapter, appendMessage, patchMessage, requireConnectedSession]);

  const sendFiles = useCallback(async (peerDeviceId: string, files: LanOutgoingFileInput[]) => {
    if (!adapter || !files.length) return;
    const session = requireConnectedSession(peerDeviceId);
    for (const file of files) {
      const normalizedMime = file.mimeType && file.mimeType !== 'application/octet-stream'
        ? file.mimeType
        : inferMimeTypeFromName(file.name);
      const transferId = createLanTransferId();
      const msgId = createMsgId('file');
      transferMessageIdRef.current.set(transferId, msgId);
      const now = new Date().toISOString();
      await appendMessage({
        id: msgId,
        peerDeviceId,
        direction: 'outgoing',
        kind: 'file',
        status: 'sending',
        textContent: file.name,
        payloadJson: null,
        fileName: file.name,
        fileUri: file.uri,
        fileMimeType: normalizedMime,
        fileSizeBytes: file.size ?? null,
        fileSha256: null,
        createdAt: now,
        updatedAt: now,
      });
      await adapter.sendFile({
        sessionId: session.sessionId,
        transferId,
        fileUri: file.uri,
        fileName: file.name,
        mimeType: normalizedMime,
        purpose: 'file',
      }).catch(() => undefined);
    }
  }, [adapter, appendMessage, requireConnectedSession]);

  const sendPickedFiles = useCallback(async (peerDeviceId: string) => {
    if (!adapter) return;
    requireConnectedSession(peerDeviceId);
    let picked: LanOutgoingFileInput[] = [];
    if (isDesktopShell()) {
      const result = await requireDesktopBridge().dialog.pickFiles({ title: '选择要发送的文件', multiple: true });
      if (result.canceled || !result.files.length) return;
      picked = result.files.map((f) => ({
        uri: f.uri,
        name: f.name,
        mimeType: inferMimeTypeFromName(f.name),
        size: f.size,
      }));
    } else {
      const result = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
      if (result.canceled || !result.assets.length) return;
      picked = result.assets.map((a) => ({
        uri: a.uri,
        name: a.name,
        mimeType: a.mimeType && a.mimeType !== 'application/octet-stream'
          ? a.mimeType
          : inferMimeTypeFromName(a.name),
        size: a.size ?? undefined,
      }));
    }
    await sendFiles(peerDeviceId, picked);
  }, [adapter, requireConnectedSession, sendFiles]);

  const cancelTransfer = useCallback(async (peerDeviceId: string, transferId: string) => {
    const session = sessionsRef.current[peerDeviceId];
    if (!session || !adapter) return;
    await adapter.cancelTransfer(session.sessionId, transferId);
  }, [adapter]);

  const sendSingleItem = useCallback(async (
    peerDeviceId: string,
    item:
      | { kind: 'post'; data: Post }
      | { kind: 'person'; data: Person }
      | { kind: 'book'; data: Book }
      | { kind: 'music'; data: MusicTrack }
      | { kind: 'photo'; data: Media },
  ) => {
    if (!adapter) return;
    const session = requireConnectedSession(peerDeviceId);
    const { bundle } = item.kind === 'post'
      ? buildSinglePostShareBundle(item.data, appState.media)
      : item.kind === 'person'
        ? buildSinglePersonShareBundle(item.data, appState.media)
        : item.kind === 'book'
          ? buildSingleBookShareBundle(item.data, appState.media)
          : item.kind === 'music'
            ? buildSingleMusicShareBundle(item.data, appState.media)
            : buildSinglePhotoShareBundle(item.data);

    const id = createMsgId('share');
    const now = new Date().toISOString();
    await appendMessage({
      id,
      peerDeviceId,
      direction: 'outgoing',
      kind: 'share_item',
      status: 'sending',
      textContent: bundle.title,
      payloadJson: JSON.stringify(bundle),
      fileName: null,
      fileUri: null,
      fileMimeType: null,
      fileSizeBytes: null,
      fileSha256: null,
      createdAt: now,
      updatedAt: now,
    });
    try {
      await adapter.sendJson(session.sessionId, serializeLanAppMessage({
        type: 'share_item',
        id,
        createdAt: now,
        bundle,
      }));
      await patchMessage(peerDeviceId, id, { status: 'sent' });
      feedback.notice(`已发送：${bundle.title}`);
    } catch (cause) {
      await patchMessage(peerDeviceId, id, { status: 'failed' });
      throw cause;
    }
  }, [adapter, appState.media, appendMessage, patchMessage, requireConnectedSession]);

  const importSharedItem = useCallback(async (message: LanMessageRecord) => {
    if (!message.payloadJson) throw new Error('分享内容为空');
    const bundle = JSON.parse(message.payloadJson) as LanShareItemBundle;
    if (!bundle.mediaManifest.length) {
      await performShareItemImport(bundle, new Map(), message.peerDeviceId, message.id);
      return;
    }
    if (!adapter) throw new Error('局域网模块不可用');
    const session = requireConnectedSession(message.peerDeviceId);
    const shareId = message.id;
    pendingShareImportRef.current.set(shareId, {
      messageId: message.id,
      sessionId: session.sessionId,
      peerDeviceId: message.peerDeviceId,
      bundle,
      neededMediaIds: new Set(bundle.mediaManifest.map((m) => m.mediaId)),
      receivedMediaUriById: new Map(),
    });
    await adapter.sendJson(session.sessionId, serializeLanAppMessage({
      type: 'sync_media_request',
      syncId: shareId,
      mediaIds: bundle.mediaManifest.map((m) => m.mediaId),
    }));
    feedback.notice(`正在拉取附件并导入：${bundle.title}`);
  }, [adapter, performShareItemImport, requireConnectedSession]);

  const startModuleSync = useCallback(async (
    peerDeviceId: string,
    scopes: LanSyncScope[],
    mode: LanSyncMode = 'bidirectional',
  ) => {
    if (!adapter) return;
    if (!scopes.length) throw new Error('请至少选择一个同步模块');
    const session = requireConnectedSession(peerDeviceId);
    const snapshot = await appState.createBackupSnapshot();
    const filtered = filterSnapshotByScopes(snapshot, scopes);
    const syncId = createMsgId('sync');
    const messageId = createMsgId('sync_msg');
    const now = new Date().toISOString();

    outgoingSyncRef.current.set(syncId, {
      syncId,
      sessionId: session.sessionId,
      peerDeviceId,
      scopes,
      mode,
      phase: 1,
      snapshot: filtered.snapshot,
      mediaManifest: filtered.mediaManifest,
      sourceLocalPaths: filtered.sourceLocalPaths,
      messageId,
    });

    const waitLabel = mode === 'bidirectional' ? '双向同步' : mode === 'pull' ? '拉取同步' : '发送同步';
    await appendMessage({
      id: messageId,
      peerDeviceId,
      direction: 'outgoing',
      kind: 'sync',
      status: 'sending',
      textContent: `等待对方确认${waitLabel}（${scopeLabelSummary(scopes)}）…`,
      payloadJson: JSON.stringify({ syncId, scopes, mode, counts: filtered.counts }),
      fileName: null,
      fileUri: null,
      fileMimeType: null,
      fileSizeBytes: null,
      fileSha256: null,
      createdAt: now,
      updatedAt: now,
    });

    await adapter.sendJson(session.sessionId, serializeLanAppMessage({
      type: 'sync_offer',
      syncId,
      scopes,
      mode,
      counts: filtered.counts,
      createdAt: now,
    }));
  }, [adapter, appState, appendMessage, requireConnectedSession]);

  const respondIncomingSync = useCallback(async (accepted: boolean) => {
    const offer = pendingIncomingSync;
    setPendingIncomingSync(null);
    if (!offer || !adapter) return;
    await adapter.sendJson(offer.sessionId, serializeLanAppMessage({
      type: 'sync_accept',
      syncId: offer.syncId,
      accepted,
      reason: accepted ? undefined : '对方拒绝了同步请求',
    })).catch(() => undefined);
    if (accepted && offer.mode === 'pull') {
      try {
        const snapshot = await appState.createBackupSnapshot();
        const filtered = filterSnapshotByScopes(snapshot, offer.scopes);
        const replySyncId = `${offer.syncId}_pull`;
        const messageId = createMsgId('sync_out');
        const now = new Date().toISOString();
        const replyCtx: OutgoingSyncContext = {
          syncId: replySyncId,
          sessionId: offer.sessionId,
          peerDeviceId: offer.peerDeviceId,
          scopes: offer.scopes,
          mode: 'pull',
          phase: 2,
          snapshot: filtered.snapshot,
          mediaManifest: filtered.mediaManifest,
          sourceLocalPaths: filtered.sourceLocalPaths,
          messageId,
        };
        outgoingSyncRef.current.set(replySyncId, replyCtx);
        await appendMessage({
          id: messageId,
          peerDeviceId: offer.peerDeviceId,
          direction: 'outgoing',
          kind: 'sync',
          status: 'sending',
          textContent: `正在向对方发送数据（${scopeLabelSummary(offer.scopes)}）…`,
          payloadJson: JSON.stringify({ syncId: replySyncId, scopes: offer.scopes, mode: 'pull', phase: 2 }),
          fileName: null,
          fileUri: null,
          fileMimeType: null,
          fileSizeBytes: null,
          fileSha256: null,
          createdAt: now,
          updatedAt: now,
        });
        await sendSyncSnapshotPhase(replyCtx);
      } catch (cause) {
        const reason = reportLanError('lan.sync.reply.send.failed', cause, '请稍后重试。');
        await adapter.sendJson(offer.sessionId, serializeLanAppMessage({
          type: 'sync_error',
          syncId: offer.syncId,
          reason,
        })).catch(() => undefined);
      }
    }
  }, [adapter, appState, appendMessage, pendingIncomingSync, sendSyncSnapshotPhase]);

  const respondPairing = useCallback(async (accept: boolean) => {
    const target = pairingSession;
    setPairingSession(null);
    if (!target || !adapter) return;
    await adapter.respondPairing(target.sessionId, accept, accept && pairingTrustChecked);
    if (accept && pairingTrustChecked) {
      await toggleTrustPeer(target.peerDeviceId, true).catch(() => undefined);
    }
  }, [adapter, pairingSession, pairingTrustChecked, toggleTrustPeer]);

  const importReceivedFile = useCallback(async (
    message: LanMessageRecord,
    target: 'album' | 'post' | 'book' | 'music' | 'backup',
  ): Promise<string> => {
    if (!message.fileUri || !message.fileName) throw new Error('文件路径不存在');
    const summary = await importLanFileToModule(
      target,
      { name: message.fileName, uri: message.fileUri, mimeType: message.fileMimeType },
      {
        albums: appState.albums,
        today: appState.today,
        saveMedia: appState.saveMedia,
        discardMedia: appState.discardMedia,
        createAlbum: appState.createAlbum,
        addPhotoToAlbum: appState.addPhotoToAlbum,
        savePost: appState.savePost,
        createBook: appState.createBook,
        importMusicTrack: appState.importMusicTrack,
        createBackupSnapshot: appState.createBackupSnapshot,
        restoreBackupSnapshot: appState.restoreBackupSnapshot,
      },
    );
    await patchMessage(message.peerDeviceId, message.id, { status: 'imported' });
    return summary;
  }, [appState, patchMessage]);

  const value = useMemo<LanSyncContextValue>(() => ({
    available: Boolean(adapter),
    running: Boolean(nodeInfo?.running),
    busy,
    nodeInfo,
    deviceName,
    discoveredPeers,
    savedPeers,
    sessions,
    activePeerId,
    messagesByPeer,
    unreadByPeer,
    transfers,
    setActivePeerId,
    setDeviceName,
    startService,
    stopService,
    refreshDiscovery,
    refreshServiceState: syncServiceState,
    connectToPeer,
    disconnectPeer,
    toggleTrustPeer,
    deletePeerHistory,
    sendTextMessage,
    sendFiles,
    sendPickedFiles,
    cancelTransfer,
    sendSingleItem,
    importSharedItem,
    startModuleSync,
    importReceivedFile,
  }), [
    activePeerId, adapter, busy, cancelTransfer, connectToPeer, deletePeerHistory,
    deviceName, disconnectPeer, discoveredPeers, importReceivedFile, importSharedItem,
    messagesByPeer, nodeInfo, refreshDiscovery, savedPeers, sendFiles, sendPickedFiles, sendSingleItem, syncServiceState,
    sendTextMessage, sessions, setActivePeerId, setDeviceName, startModuleSync, startService,
    stopService, toggleTrustPeer, transfers, unreadByPeer,
  ]);

  return (
    <LanSyncContext.Provider value={value}>
      {children}
      {pairingSession ? (
        <FeedbackDialog onRequestClose={() => void respondPairing(false)}>
          <Text style={dialogStyles.title}>
            {pairingSession.state === 'pairing_incoming' ? '收到连接请求' : '等待对方确认'}
          </Text>
          <Text style={dialogStyles.subtitle}>{pairingSession.peerDeviceName}</Text>
          <View style={dialogStyles.codeBox}>
            <Text style={dialogStyles.codeText}>{pairingSession.pairingCode ?? '------'}</Text>
          </View>
          {pairingSession.state === 'pairing_incoming' ? (
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: pairingTrustChecked }}
              onPress={() => setPairingTrustChecked((v) => !v)}
              style={dialogStyles.trustRow}
            >
              <View style={[dialogStyles.checkbox, pairingTrustChecked && dialogStyles.checkboxChecked]} />
              <Text style={dialogStyles.trustLabel}>信任此设备（下次免配对直连）</Text>
            </Pressable>
          ) : null}
          <View style={dialogStyles.actions}>
            <Pressable onPress={() => void respondPairing(false)} style={[dialogStyles.button, dialogStyles.secondaryButton]}>
              <Text style={dialogStyles.secondaryText}>
                {pairingSession.state === 'pairing_incoming' ? '拒绝' : '取消'}
              </Text>
            </Pressable>
            {pairingSession.state === 'pairing_incoming' ? (
              <Pressable onPress={() => void respondPairing(true)} style={[dialogStyles.button, dialogStyles.primaryButton]}>
                <Text style={dialogStyles.primaryText}>确认连接</Text>
              </Pressable>
            ) : null}
          </View>
        </FeedbackDialog>
      ) : null}
      {pendingIncomingSync ? (
        <FeedbackDialog onRequestClose={() => void respondIncomingSync(false)}>
          <Text style={dialogStyles.title}>
            {pendingIncomingSync.mode === 'bidirectional'
              ? '接收双向同步请求'
              : pendingIncomingSync.mode === 'pull'
                ? '对方请求拉取数据'
                : '接收内容同步'}
          </Text>
          <Text style={dialogStyles.subtitle}>
            {`${pendingIncomingSync.peerDeviceName} · ${scopeLabelSummary(pendingIncomingSync.scopes)}`}
          </Text>
          <View style={dialogStyles.countsBox}>
            {Object.entries(pendingIncomingSync.counts).map(([key, count]) => (
              <Text key={key} style={dialogStyles.countLine}>
                {`${LAN_SYNC_SCOPES.find((s) => s.id === key)?.label ?? key}：${count} 项`}
              </Text>
            ))}
          </View>
          <View style={dialogStyles.actions}>
            <Pressable onPress={() => void respondIncomingSync(false)} style={[dialogStyles.button, dialogStyles.secondaryButton]}>
              <Text style={dialogStyles.secondaryText}>拒绝</Text>
            </Pressable>
            <Pressable onPress={() => void respondIncomingSync(true)} style={[dialogStyles.button, dialogStyles.primaryButton]}>
              <Text style={dialogStyles.primaryText}>同意合并</Text>
            </Pressable>
          </View>
        </FeedbackDialog>
      ) : null}
    </LanSyncContext.Provider>
  );
}

export function useLanSync(): LanSyncContextValue {
  const ctx = useContext(LanSyncContext);
  if (!ctx) throw new Error('useLanSync must be used inside LanSyncProvider');
  return ctx;
}

const dialogStyles = createThemedStyles(() => ({
  title: { color: colors.ink, fontFamily: typography.display, fontSize: 18, fontWeight: '700' },
  subtitle: { marginTop: spacing.xs, color: colors.inkSoft, fontSize: 13, lineHeight: 20 },
  codeBox: {
    marginTop: spacing.lg,
    paddingVertical: spacing.md,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.lifeLine,
    borderRadius: radius.md,
    backgroundColor: colors.lifeLight,
  },
  codeText: { color: colors.life, fontFamily: typography.mono, fontSize: 28, fontWeight: '700', letterSpacing: 6, ...TABULAR_NUMS },
  trustRow: { marginTop: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  checkbox: { width: 18, height: 18, borderWidth: 1.5, borderColor: colors.line, borderRadius: 4, backgroundColor: colors.sheet },
  checkboxChecked: { borderColor: colors.life, backgroundColor: colors.life },
  trustLabel: { color: colors.inkSoft, fontSize: 13 },
  countsBox: {
    marginTop: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.sheetSubtle,
    gap: 4,
  },
  countLine: { color: colors.ink, fontSize: 13, fontFamily: typography.mono, ...TABULAR_NUMS },
  actions: { marginTop: spacing.lg, flexDirection: 'row', gap: spacing.sm, justifyContent: 'flex-end' },
  button: { minHeight: 42, paddingHorizontal: spacing.lg, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md },
  secondaryButton: { borderWidth: 1, borderColor: colors.line, backgroundColor: colors.sheet },
  primaryButton: { backgroundColor: colors.life },
  secondaryText: { color: colors.inkSoft, fontSize: 14, fontWeight: '600' },
  primaryText: { color: colors.onLife, fontSize: 14, fontWeight: '700' },
}));
