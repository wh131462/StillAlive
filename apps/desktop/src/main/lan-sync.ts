import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type {
  LanConnectionState,
  LanNodeInfo,
  LanPlatform,
  LanSendFileRequest,
  LanSessionInfo,
  LanStartConfig,
  LanTransportEvent,
} from '@still-alive/types';
import {
  createNonceBase64,
  deriveSessionKeys,
  encodeFrame,
  fingerprintForPublicKey,
  generateP256KeyPair,
  LAN_FILE_CHUNK_BYTES,
  LAN_FRAME_ENCRYPTED,
  LAN_FRAME_HELLO,
  LAN_INNER_APP_JSON,
  LAN_INNER_FILE_CANCEL,
  LAN_INNER_FILE_CHUNK,
  LAN_INNER_FILE_END,
  LAN_INNER_FILE_META,
  LAN_INNER_PAIR_AUTH,
  LAN_INNER_PING,
  LAN_INNER_PONG,
  LanCipher,
  LanFrameDecoder,
  loadP256KeyPair,
  type LanHelloMessage,
  type LanKeyPair,
} from './lan-crypto';
import { LanDiscoveryService, listLocalLanIPv4Addresses } from './lan-mdns';

const HEARTBEAT_INTERVAL_MS = 15_000;
const HEARTBEAT_TIMEOUT_MS = 45_000;
const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const SESSION_IDLE_REASON = '长时间无操作，已自动断开连接';
const PROGRESS_INTERVAL_MS = 120;
const NETWORK_WATCH_INTERVAL_MS = 3_000;

export interface LanPathResolver {
  resolveUriToPath(uri: string): string;
  pathToUri(root: 'document' | 'cache', absolutePath: string): string;
  getRootDir(root: 'document' | 'cache'): string;
}

interface ActiveIncomingFile {
  transferId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  expectedSha256: string;
  purpose: 'file' | 'sync_media';
  metaJson?: string | undefined;
  partPath: string;
  finalPath: string;
  root: 'document' | 'cache';
  fd: number;
  hash: crypto.Hash;
  bytesDone: number;
  lastProgressAt: number;
}

interface ActiveOutgoingFile {
  transferId: string;
  cancelled: boolean;
}

interface LanSession {
  id: string;
  socket: net.Socket;
  isInitiator: boolean;
  peerHost: string;
  peerPort: number;
  decoder: LanFrameDecoder;
  localEphemeral: LanKeyPair;
  localHello: LanHelloMessage;
  peerHello: LanHelloMessage | null;
  cipher: LanCipher | null;
  state: LanConnectionState;
  pairingCode: string | null;
  peerFingerprint: string;
  localAccepted: boolean;
  peerAccepted: boolean;
  localTrusted: boolean;
  peerTrusted: boolean;
  lastActivityAt: number;
  lastUserActivityAt: number;
  incomingFiles: Map<string, ActiveIncomingFile>;
  outgoingFiles: Map<string, ActiveOutgoingFile>;
  closed: boolean;
}

function sanitizeFileName(name: string): string {
  const base = path.basename(name).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
  return (base || 'file.bin').slice(0, 180);
}

function uniqueFilePath(dir: string, desiredName: string): string {
  const safe = sanitizeFileName(desiredName);
  const ext = path.extname(safe);
  const stem = safe.slice(0, safe.length - ext.length) || 'file';
  let candidate = path.join(dir, safe);
  let counter = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${stem}-${counter}${ext}`);
    counter += 1;
  }
  return candidate;
}

async function computeFileSha256(filePath: string): Promise<{ sizeBytes: number; sha256: string }> {
  const stat = await fs.promises.stat(filePath);
  if (!stat.isFile()) throw new Error('只能发送普通文件');
  const hash = crypto.createHash('sha256');
  await new Promise<void>((resolve, reject) => {
    const stream = fs.createReadStream(filePath, { highWaterMark: 256 * 1024 });
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve());
  });
  return { sizeBytes: stat.size, sha256: hash.digest('hex') };
}

function normalizePlatform(value: string): LanPlatform {
  if (value === 'ios' || value === 'android' || value === 'macos' || value === 'windows' || value === 'linux') {
    return value;
  }
  return 'unknown';
}

export class LanSyncService {
  private readonly pathResolver: LanPathResolver;
  private readonly emitEvent: (event: LanTransportEvent) => void;
  private config: LanStartConfig | null = null;
  private identityKey: LanKeyPair | null = null;
  private trustedDevices: Record<string, string> = {};
  private server: net.Server | null = null;
  private discovery: LanDiscoveryService | null = null;
  private port = 0;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private networkWatchTimer: NodeJS.Timeout | null = null;
  private lastAddressesKey = '';
  private readonly sessions = new Map<string, LanSession>();

  constructor(pathResolver: LanPathResolver, emitEvent: (event: LanTransportEvent) => void) {
    this.pathResolver = pathResolver;
    this.emitEvent = emitEvent;
  }

  getNodeInfo(): LanNodeInfo | null {
    if (!this.config || !this.identityKey) return null;
    return {
      running: this.server !== null,
      deviceId: this.config.deviceId,
      deviceName: this.config.deviceName,
      platform: this.config.platform,
      appVersion: this.config.appVersion,
      port: this.port,
      addresses: listLocalLanIPv4Addresses(),
      fingerprint: fingerprintForPublicKey(this.identityKey.publicKeyBase64),
    };
  }

  getSessions(): LanSessionInfo[] {
    const sessions: LanSessionInfo[] = [];
    for (const session of this.sessions.values()) {
      const info = this.sessionInfo(session);
      if (info) sessions.push(info);
    }
    return sessions;
  }

  static generateIdentityKeyPair(): { privateKeyBase64: string; publicKeyBase64: string } {
    const pair = generateP256KeyPair();
    return {
      privateKeyBase64: pair.privateKeyBase64,
      publicKeyBase64: pair.publicKeyBase64,
    };
  }

  async start(config: LanStartConfig): Promise<LanNodeInfo> {
    await this.stop();
    const identityKey = loadP256KeyPair(config.identityPrivateKeyBase64, config.identityPublicKeyBase64);
    this.config = { ...config };
    this.identityKey = identityKey;
    this.trustedDevices = { ...config.trustedDevices };

    const server = net.createServer((socket) => {
      this.attachSocket(socket, false, socket.remoteAddress?.replace(/^::ffff:/, '') ?? '', socket.remotePort ?? 0);
    });
    const port = await new Promise<number>((resolve, reject) => {
      const onInitialError = (err: Error) => {
        if (config.preferredPort && config.preferredPort > 0) {
          server.removeListener('error', onInitialError);
          server.once('error', reject);
          server.listen(0, '0.0.0.0');
          return;
        }
        reject(err);
      };
      server.once('error', onInitialError);
      server.once('listening', () => {
        server.removeListener('error', onInitialError);
        const addr = server.address();
        if (addr && typeof addr === 'object') resolve(addr.port);
        else reject(new Error('无法获取局域网监听端口'));
      });
      server.listen(config.preferredPort && config.preferredPort > 0 ? config.preferredPort : 0, '0.0.0.0');
    });
    server.on('error', (error) => {
      this.emitEvent({ type: 'error', message: error.message || '局域网服务异常' });
    });
    this.server = server;
    this.port = port;

    this.discovery = new LanDiscoveryService({
      deviceId: config.deviceId,
      deviceName: config.deviceName,
      platform: config.platform,
      appVersion: config.appVersion,
      port,
      onPeerDiscovered: (peer) => this.emitEvent({ type: 'peer_discovered', peer }),
      onPeerLost: (deviceId) => this.emitEvent({ type: 'peer_lost', deviceId }),
    });
    await this.discovery.start();

    this.heartbeatTimer = setInterval(() => this.runHeartbeat(), HEARTBEAT_INTERVAL_MS);
    this.lastAddressesKey = listLocalLanIPv4Addresses().join(',');
    this.networkWatchTimer = setInterval(() => this.checkNetworkChange(false), NETWORK_WATCH_INTERVAL_MS);

    const node = this.getNodeInfo()!;
    this.emitEvent({ type: 'node_state', node });
    return node;
  }

  async stop(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.networkWatchTimer) {
      clearInterval(this.networkWatchTimer);
      this.networkWatchTimer = null;
    }
    this.lastAddressesKey = '';
    this.discovery?.stop();
    this.discovery = null;

    for (const session of [...this.sessions.values()]) {
      this.closeSession(session, '服务已停止');
    }
    this.sessions.clear();

    const server = this.server;
    this.server = null;
    this.port = 0;
    if (server) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }
    if (this.config && this.identityKey) {
      this.emitEvent({ type: 'node_state', node: this.getNodeInfo()! });
    }
  }

  refreshDiscovery(): void {
    this.checkNetworkChange(true);
  }

  private checkNetworkChange(forceRefresh: boolean): void {
    if (!this.server || !this.config || !this.identityKey) return;
    const nextAddresses = listLocalLanIPv4Addresses();
    const nextKey = nextAddresses.join(',');
    const changed = nextKey !== this.lastAddressesKey;
    if (!changed && !forceRefresh) return;
    this.lastAddressesKey = nextKey;
    if (changed) {
      const node = this.getNodeInfo();
      if (node) this.emitEvent({ type: 'node_state', node });
      void this.discovery?.handleNetworkChange();
    } else if (forceRefresh) {
      this.discovery?.refresh();
    }
  }

  setTrustedDevices(trustedDevices: Record<string, string>): void {
    this.trustedDevices = { ...trustedDevices };
  }

  async connect(host: string, port: number): Promise<void> {
    if (!this.config || !this.identityKey || !this.server) {
      throw new Error('请先开启局域网服务');
    }
    const trimmedHost = host.trim();
    if (!trimmedHost || !Number.isInteger(port) || port <= 0 || port > 65535) {
      throw new Error('请输入有效的 IP 地址和端口');
    }
    const socket = net.createConnection({ host: trimmedHost, port });
    socket.setNoDelay(true);
    const session = this.attachSocket(socket, true, trimmedHost, port);
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        socket.removeListener('connect', onConnect);
        socket.removeListener('error', onError);
      };
      const onConnect = () => {
        cleanup();
        this.sendHello(session);
        resolve();
      };
      const onError = (error: Error) => {
        cleanup();
        this.closeSession(session, error.message || '连接失败');
        reject(error);
      };
      socket.once('connect', onConnect);
      socket.once('error', onError);
    });
  }

  respondPairing(sessionId: string, accept: boolean, trust: boolean): void {
    const session = this.sessions.get(sessionId);
    if (!session || !session.cipher || !session.peerHello) {
      throw new Error('会话不存在或尚未完成握手');
    }
    if (accept) {
      session.localAccepted = true;
      session.localTrusted = trust;
      if (trust) {
        this.trustedDevices[session.peerHello.deviceId] = session.peerFingerprint;
      }
      this.sendEncryptedJson(session, LAN_INNER_PAIR_AUTH, { accepted: true, trusted: trust });
      this.evaluatePairingCompletion(session);
    } else {
      this.sendEncryptedJson(session, LAN_INNER_PAIR_AUTH, { accepted: false, trusted: false, reason: '对方拒绝了配对请求' });
      this.closeSession(session, '已拒绝配对请求');
    }
  }

  disconnect(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    this.closeSession(session, '已主动断开连接');
  }

  sendJson(sessionId: string, payload: string): void {
    const session = this.requireConnectedSession(sessionId);
    session.lastUserActivityAt = Date.now();
    this.sendEncrypted(session, LAN_INNER_APP_JSON, Buffer.from(payload, 'utf8'));
  }

  async sendFile(request: LanSendFileRequest): Promise<void> {
    const session = this.requireConnectedSession(request.sessionId);
    const absolutePath = this.pathResolver.resolveUriToPath(request.fileUri);
    const { sizeBytes, sha256 } = await computeFileSha256(absolutePath);
    const transferId = request.transferId;
    const transferState: ActiveOutgoingFile = { transferId, cancelled: false };
    session.outgoingFiles.set(transferId, transferState);
    session.lastUserActivityAt = Date.now();

    const peerDeviceId = session.peerHello!.deviceId;
    this.emitEvent({
      type: 'file_started',
      sessionId: session.id,
      peerDeviceId,
      transferId,
      direction: 'outgoing',
      fileName: request.fileName,
      mimeType: request.mimeType,
      sizeBytes,
      sha256,
      purpose: request.purpose,
      ...(request.metaJson !== undefined ? { metaJson: request.metaJson } : {}),
    });

    try {
      this.sendEncryptedJson(session, LAN_INNER_FILE_META, {
        transferId,
        fileName: request.fileName,
        mimeType: request.mimeType,
        sizeBytes,
        sha256,
        purpose: request.purpose,
        metaJson: request.metaJson,
      });

      const transferIdBytes = Buffer.from(transferId, 'utf8');
      if (transferIdBytes.length > 255) throw new Error('transferId 过长');

      const fd = await fs.promises.open(absolutePath, 'r');
      let bytesDone = 0;
      let lastProgressAt = 0;
      const chunkBuffer = Buffer.allocUnsafe(LAN_FILE_CHUNK_BYTES);
      try {
        while (true) {
          if (session.closed || transferState.cancelled) {
            throw new Error(transferState.cancelled ? '传输已取消' : '连接已断开');
          }
          const { bytesRead } = await fd.read(chunkBuffer, 0, LAN_FILE_CHUNK_BYTES, bytesDone);
          if (bytesRead <= 0) break;
          const payload = Buffer.allocUnsafe(1 + transferIdBytes.length + bytesRead);
          payload[0] = transferIdBytes.length;
          transferIdBytes.copy(payload, 1);
          chunkBuffer.copy(payload, 1 + transferIdBytes.length, 0, bytesRead);
          await this.sendEncryptedWithBackpressure(session, LAN_INNER_FILE_CHUNK, payload);
          session.lastUserActivityAt = Date.now();
          bytesDone += bytesRead;
          const now = Date.now();
          if (now - lastProgressAt >= PROGRESS_INTERVAL_MS || bytesDone === sizeBytes) {
            lastProgressAt = now;
            this.emitEvent({
              type: 'file_progress',
              sessionId: session.id,
              peerDeviceId,
              transferId,
              direction: 'outgoing',
              bytesDone,
              bytesTotal: sizeBytes,
            });
          }
        }
      } finally {
        await fd.close();
      }

      this.sendEncryptedJson(session, LAN_INNER_FILE_END, { transferId, sha256 });
      this.emitEvent({
        type: 'file_sent',
        sessionId: session.id,
        peerDeviceId,
        transferId,
        sizeBytes,
        sha256,
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : '文件发送失败';
      if (!session.closed) {
        try {
          this.sendEncryptedJson(session, LAN_INNER_FILE_CANCEL, { transferId, reason });
        } catch { /* ignore */ }
      }
      this.emitEvent({
        type: 'file_failed',
        sessionId: session.id,
        peerDeviceId,
        transferId,
        direction: 'outgoing',
        reason,
      });
      throw error;
    } finally {
      session.outgoingFiles.delete(transferId);
    }
  }

  cancelTransfer(sessionId: string, transferId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    const outgoing = session.outgoingFiles.get(transferId);
    if (outgoing) {
      outgoing.cancelled = true;
    }
    const incoming = session.incomingFiles.get(transferId);
    if (incoming) {
      this.abortIncomingFile(session, incoming, '已取消接收');
    }
    if (!session.closed && session.cipher) {
      try {
        this.sendEncryptedJson(session, LAN_INNER_FILE_CANCEL, { transferId, reason: '对方已取消传输' });
      } catch { /* ignore */ }
    }
  }

  private attachSocket(socket: net.Socket, isInitiator: boolean, peerHost: string, peerPort: number): LanSession {
    if (!this.config || !this.identityKey) {
      socket.destroy();
      throw new Error('局域网服务未初始化');
    }
    const localEphemeral = generateP256KeyPair();
    const localHello: LanHelloMessage = {
      v: 1,
      deviceId: this.config.deviceId,
      deviceName: this.config.deviceName,
      platform: this.config.platform,
      appVersion: this.config.appVersion,
      identityPubKey: this.identityKey.publicKeyBase64,
      ephemeralPubKey: localEphemeral.publicKeyBase64,
      nonce: createNonceBase64(),
    };
    const session: LanSession = {
      id: `lan_${crypto.randomUUID()}`,
      socket,
      isInitiator,
      peerHost,
      peerPort,
      decoder: new LanFrameDecoder(),
      localEphemeral,
      localHello,
      peerHello: null,
      cipher: null,
      state: 'connecting',
      pairingCode: null,
      peerFingerprint: '',
      localAccepted: false,
      peerAccepted: false,
      localTrusted: false,
      peerTrusted: false,
      lastActivityAt: Date.now(),
      lastUserActivityAt: Date.now(),
      incomingFiles: new Map(),
      outgoingFiles: new Map(),
      closed: false,
    };
    this.sessions.set(session.id, session);
    socket.setNoDelay(true);
    socket.on('data', (chunk) => {
      session.lastActivityAt = Date.now();
      this.handleSocketData(session, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    socket.on('error', (error) => {
      this.closeSession(session, error.message || '网络异常');
    });
    socket.on('close', () => {
      this.closeSession(session, '连接已关闭');
    });
    return session;
  }

  private sendHello(session: LanSession): void {
    const body = Buffer.from(JSON.stringify(session.localHello), 'utf8');
    session.socket.write(encodeFrame(LAN_FRAME_HELLO, body));
  }

  private handleSocketData(session: LanSession, chunk: Buffer): void {
    if (session.closed) return;
    let frames;
    try {
      frames = session.decoder.push(chunk);
    } catch (error) {
      this.closeSession(session, error instanceof Error ? error.message : '协议解析失败');
      return;
    }

    for (const frame of frames) {
      if (session.closed) break;
      if (!session.cipher) {
        if (frame.type !== LAN_FRAME_HELLO) {
          this.closeSession(session, '握手前收到非法帧');
          return;
        }
        this.handleHello(session, frame.body);
      } else {
        if (frame.type !== LAN_FRAME_ENCRYPTED) {
          this.closeSession(session, '握手后收到明文帧');
          return;
        }
        this.handleEncryptedFrame(session, frame.body);
      }
    }
  }

  private handleHello(session: LanSession, body: Buffer): void {
    if (!this.identityKey || !this.config) return;
    let peerHello: LanHelloMessage;
    try {
      peerHello = JSON.parse(body.toString('utf8')) as LanHelloMessage;
    } catch {
      this.closeSession(session, '握手数据格式无效');
      return;
    }
    if (
      peerHello.v !== 1 ||
      typeof peerHello.deviceId !== 'string' ||
      !peerHello.deviceId ||
      typeof peerHello.identityPubKey !== 'string' ||
      typeof peerHello.ephemeralPubKey !== 'string' ||
      typeof peerHello.nonce !== 'string'
    ) {
      this.closeSession(session, '握手字段缺失或版本不兼容');
      return;
    }
    if (peerHello.deviceId === this.config.deviceId) {
      this.closeSession(session, '无法连接当前设备自身');
      return;
    }

    session.peerHello = peerHello;
    if (!session.isInitiator) {
      this.sendHello(session);
    }

    try {
      const derived = deriveSessionKeys({
        isInitiator: session.isInitiator,
        localIdentity: this.identityKey,
        localEphemeral: session.localEphemeral,
        initiatorHello: session.isInitiator ? session.localHello : peerHello,
        responderHello: session.isInitiator ? peerHello : session.localHello,
      });
      session.cipher = new LanCipher(derived.encryptKey, derived.decryptKey);
      session.pairingCode = derived.pairingCode;
      session.peerFingerprint = derived.peerFingerprint;
    } catch (error) {
      this.closeSession(session, error instanceof Error ? error.message : '密钥协商失败');
      return;
    }

    const trustedFingerprint = this.trustedDevices[peerHello.deviceId];
    const isTrusted = Boolean(trustedFingerprint && trustedFingerprint === session.peerFingerprint);
    if (isTrusted) {
      session.localAccepted = true;
      session.localTrusted = true;
      this.sendEncryptedJson(session, LAN_INNER_PAIR_AUTH, { accepted: true, trusted: true });
      this.emitSessionState(session);
    } else {
      session.state = session.isInitiator ? 'pairing_outgoing' : 'pairing_incoming';
      this.emitSessionState(session);
    }
  }

  private handleEncryptedFrame(session: LanSession, body: Buffer): void {
    if (!session.cipher || !session.peerHello) return;
    let decrypted;
    try {
      decrypted = session.cipher.decrypt(body);
    } catch (error) {
      this.closeSession(session, error instanceof Error ? error.message : '解密失败');
      return;
    }

    switch (decrypted.innerType) {
      case LAN_INNER_PAIR_AUTH:
        this.handlePairAuth(session, decrypted.payload);
        break;
      case LAN_INNER_PING:
        this.sendEncrypted(session, LAN_INNER_PONG, Buffer.alloc(0));
        break;
      case LAN_INNER_PONG:
        break;
      case LAN_INNER_APP_JSON:
        if (session.state !== 'connected') {
          this.closeSession(session, '未完成配对前收到业务消息');
          return;
        }
        session.lastUserActivityAt = Date.now();
        this.emitEvent({
          type: 'json_received',
          sessionId: session.id,
          peerDeviceId: session.peerHello.deviceId,
          payload: decrypted.payload.toString('utf8'),
        });
        break;
      case LAN_INNER_FILE_META:
        if (session.state !== 'connected') return;
        session.lastUserActivityAt = Date.now();
        this.handleFileMeta(session, decrypted.payload);
        break;
      case LAN_INNER_FILE_CHUNK:
        if (session.state !== 'connected') return;
        session.lastUserActivityAt = Date.now();
        this.handleFileChunk(session, decrypted.payload);
        break;
      case LAN_INNER_FILE_END:
        if (session.state !== 'connected') return;
        session.lastUserActivityAt = Date.now();
        this.handleFileEnd(session, decrypted.payload);
        break;
      case LAN_INNER_FILE_CANCEL:
        session.lastUserActivityAt = Date.now();
        this.handleFileCancel(session, decrypted.payload);
        break;
      default:
        break;
    }
  }

  private handlePairAuth(session: LanSession, payload: Buffer): void {
    let auth: { accepted?: boolean; trusted?: boolean; reason?: string };
    try {
      auth = JSON.parse(payload.toString('utf8')) as { accepted?: boolean; trusted?: boolean; reason?: string };
    } catch {
      this.closeSession(session, '配对确认格式无效');
      return;
    }
    if (!auth.accepted) {
      this.closeSession(session, auth.reason || '对方拒绝了配对请求');
      return;
    }
    session.peerAccepted = true;
    session.peerTrusted = Boolean(auth.trusted);
    // 发起方在收到对方同意后，若尚未本地确认则自动同步完成（因 6 位码由发起方和接收方人工核对，接收方已点击确认）。
    if (session.isInitiator && !session.localAccepted) {
      session.localAccepted = true;
      session.localTrusted = session.peerTrusted;
      if (session.peerTrusted && session.peerHello) {
        this.trustedDevices[session.peerHello.deviceId] = session.peerFingerprint;
      }
      this.sendEncryptedJson(session, LAN_INNER_PAIR_AUTH, { accepted: true, trusted: session.localTrusted });
    }
    this.evaluatePairingCompletion(session);
  }

  private evaluatePairingCompletion(session: LanSession): void {
    if (session.localAccepted && session.peerAccepted) {
      session.state = 'connected';
      session.lastUserActivityAt = Date.now();
      this.emitSessionState(session);
    }
  }

  private handleFileMeta(session: LanSession, payload: Buffer): void {
    if (!session.peerHello) return;
    let meta: {
      transferId?: string;
      fileName?: string;
      mimeType?: string;
      sizeBytes?: number;
      sha256?: string;
      purpose?: 'file' | 'sync_media';
      metaJson?: string;
    };
    try {
      meta = JSON.parse(payload.toString('utf8')) as typeof meta;
    } catch {
      return;
    }
    if (!meta.transferId || !meta.fileName || typeof meta.sizeBytes !== 'number' || !meta.sha256) return;
    const purpose = meta.purpose === 'sync_media' ? 'sync_media' : 'file';
    const root: 'document' | 'cache' = purpose === 'sync_media' ? 'cache' : 'document';
    const subDir = purpose === 'sync_media' ? 'lan-sync-temp' : 'lan-received';
    const dir = path.join(this.pathResolver.getRootDir(root), subDir);
    fs.mkdirSync(dir, { recursive: true });
    const finalPath = uniqueFilePath(dir, meta.fileName);
    const partPath = `${finalPath}.${meta.transferId}.part`;

    let fd: number;
    try {
      fd = fs.openSync(partPath, 'w');
    } catch (error) {
      this.emitEvent({
        type: 'file_failed',
        sessionId: session.id,
        peerDeviceId: session.peerHello.deviceId,
        transferId: meta.transferId,
        direction: 'incoming',
        reason: error instanceof Error ? error.message : '无法创建接收文件',
      });
      return;
    }

    const incoming: ActiveIncomingFile = {
      transferId: meta.transferId,
      fileName: meta.fileName,
      mimeType: meta.mimeType || 'application/octet-stream',
      sizeBytes: meta.sizeBytes,
      expectedSha256: meta.sha256,
      purpose,
      metaJson: meta.metaJson,
      partPath,
      finalPath,
      root,
      fd,
      hash: crypto.createHash('sha256'),
      bytesDone: 0,
      lastProgressAt: 0,
    };
    session.incomingFiles.set(meta.transferId, incoming);
    this.emitEvent({
      type: 'file_started',
      sessionId: session.id,
      peerDeviceId: session.peerHello.deviceId,
      transferId: incoming.transferId,
      direction: 'incoming',
      fileName: incoming.fileName,
      mimeType: incoming.mimeType,
      sizeBytes: incoming.sizeBytes,
      sha256: incoming.expectedSha256,
      purpose: incoming.purpose,
      ...(incoming.metaJson !== undefined ? { metaJson: incoming.metaJson } : {}),
    });
  }

  private handleFileChunk(session: LanSession, payload: Buffer): void {
    if (!session.peerHello || payload.length < 2) return;
    const idLen = payload[0] ?? 0;
    if (idLen <= 0 || 1 + idLen > payload.length) return;
    const transferId = payload.subarray(1, 1 + idLen).toString('utf8');
    const incoming = session.incomingFiles.get(transferId);
    if (!incoming) return;
    const chunk = payload.subarray(1 + idLen);
    try {
      fs.writeSync(incoming.fd, chunk);
      incoming.hash.update(chunk);
      incoming.bytesDone += chunk.length;
      const now = Date.now();
      if (now - incoming.lastProgressAt >= PROGRESS_INTERVAL_MS || incoming.bytesDone >= incoming.sizeBytes) {
        incoming.lastProgressAt = now;
        this.emitEvent({
          type: 'file_progress',
          sessionId: session.id,
          peerDeviceId: session.peerHello.deviceId,
          transferId,
          direction: 'incoming',
          bytesDone: incoming.bytesDone,
          bytesTotal: incoming.sizeBytes,
        });
      }
    } catch (error) {
      this.abortIncomingFile(session, incoming, error instanceof Error ? error.message : '写入接收文件失败');
    }
  }

  private handleFileEnd(session: LanSession, payload: Buffer): void {
    if (!session.peerHello) return;
    let end: { transferId?: string; sha256?: string };
    try {
      end = JSON.parse(payload.toString('utf8')) as typeof end;
    } catch {
      return;
    }
    if (!end.transferId) return;
    const incoming = session.incomingFiles.get(end.transferId);
    if (!incoming) return;
    session.incomingFiles.delete(end.transferId);
    try {
      fs.closeSync(incoming.fd);
    } catch { /* ignore */ }
    const actualSha256 = incoming.hash.digest('hex');
    if (incoming.bytesDone !== incoming.sizeBytes || actualSha256 !== incoming.expectedSha256 || (end.sha256 && end.sha256 !== actualSha256)) {
      try { fs.unlinkSync(incoming.partPath); } catch { /* ignore */ }
      this.emitEvent({
        type: 'file_failed',
        sessionId: session.id,
        peerDeviceId: session.peerHello.deviceId,
        transferId: incoming.transferId,
        direction: 'incoming',
        reason: '文件完整性校验失败',
      });
      return;
    }
    try {
      fs.renameSync(incoming.partPath, incoming.finalPath);
      const localUri = this.pathResolver.pathToUri(incoming.root, incoming.finalPath);
      this.emitEvent({
        type: 'file_received',
        sessionId: session.id,
        peerDeviceId: session.peerHello.deviceId,
        transferId: incoming.transferId,
        fileName: incoming.fileName,
        mimeType: incoming.mimeType,
        sizeBytes: incoming.sizeBytes,
        sha256: actualSha256,
        localUri,
        purpose: incoming.purpose,
        ...(incoming.metaJson !== undefined ? { metaJson: incoming.metaJson } : {}),
      });
    } catch (error) {
      try { fs.unlinkSync(incoming.partPath); } catch { /* ignore */ }
      this.emitEvent({
        type: 'file_failed',
        sessionId: session.id,
        peerDeviceId: session.peerHello.deviceId,
        transferId: incoming.transferId,
        direction: 'incoming',
        reason: error instanceof Error ? error.message : '保存接收文件失败',
      });
    }
  }

  private handleFileCancel(session: LanSession, payload: Buffer): void {
    let cancel: { transferId?: string; reason?: string };
    try {
      cancel = JSON.parse(payload.toString('utf8')) as typeof cancel;
    } catch {
      return;
    }
    if (!cancel.transferId) return;
    const outgoing = session.outgoingFiles.get(cancel.transferId);
    if (outgoing) outgoing.cancelled = true;
    const incoming = session.incomingFiles.get(cancel.transferId);
    if (incoming) this.abortIncomingFile(session, incoming, cancel.reason || '对方取消了传输');
  }

  private abortIncomingFile(session: LanSession, incoming: ActiveIncomingFile, reason: string): void {
    session.incomingFiles.delete(incoming.transferId);
    try { fs.closeSync(incoming.fd); } catch { /* ignore */ }
    try { fs.unlinkSync(incoming.partPath); } catch { /* ignore */ }
    if (session.peerHello) {
      this.emitEvent({
        type: 'file_failed',
        sessionId: session.id,
        peerDeviceId: session.peerHello.deviceId,
        transferId: incoming.transferId,
        direction: 'incoming',
        reason,
      });
    }
  }

  private requireConnectedSession(sessionId: string): LanSession {
    const session = this.sessions.get(sessionId);
    if (!session || session.closed || session.state !== 'connected' || !session.cipher || !session.peerHello) {
      throw new Error('当前设备尚未连接');
    }
    return session;
  }

  private sendEncryptedJson(session: LanSession, innerType: number, value: unknown): void {
    this.sendEncrypted(session, innerType, Buffer.from(JSON.stringify(value), 'utf8'));
  }

  private sendEncrypted(session: LanSession, innerType: number, payload: Buffer): void {
    if (session.closed || !session.cipher) throw new Error('加密通道未就绪');
    const encrypted = session.cipher.encrypt(innerType, payload);
    session.socket.write(encodeFrame(LAN_FRAME_ENCRYPTED, encrypted));
  }

  private async sendEncryptedWithBackpressure(session: LanSession, innerType: number, payload: Buffer): Promise<void> {
    if (session.closed || !session.cipher) throw new Error('加密通道未就绪');
    const encrypted = session.cipher.encrypt(innerType, payload);
    const frame = encodeFrame(LAN_FRAME_ENCRYPTED, encrypted);
    const flushed = session.socket.write(frame);
    if (!flushed) {
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          session.socket.removeListener('drain', onDrain);
          session.socket.removeListener('close', onClose);
          session.socket.removeListener('error', onError);
        };
        const onDrain = () => { cleanup(); resolve(); };
        const onClose = () => { cleanup(); reject(new Error('连接已断开')); };
        const onError = (err: Error) => { cleanup(); reject(err); };
        session.socket.once('drain', onDrain);
        session.socket.once('close', onClose);
        session.socket.once('error', onError);
      });
    }
  }

  private sessionInfo(session: LanSession): LanSessionInfo | null {
    if (!session.peerHello) return null;
    const trusted = this.trustedDevices[session.peerHello.deviceId] === session.peerFingerprint;
    return {
      sessionId: session.id,
      peerDeviceId: session.peerHello.deviceId,
      peerDeviceName: session.peerHello.deviceName,
      peerPlatform: normalizePlatform(session.peerHello.platform),
      peerAppVersion: session.peerHello.appVersion,
      peerHost: session.peerHost,
      peerPort: session.peerPort,
      peerFingerprint: session.peerFingerprint,
      state: session.state,
      pairingCode: session.pairingCode,
      trusted,
      isInitiator: session.isInitiator,
    };
  }

  private emitSessionState(session: LanSession): void {
    const info = this.sessionInfo(session);
    if (!info) return;
    this.emitEvent({ type: 'session_state', session: info });
  }

  private runHeartbeat(): void {
    const now = Date.now();
    for (const session of [...this.sessions.values()]) {
      if (session.closed) continue;
      if (now - session.lastActivityAt > HEARTBEAT_TIMEOUT_MS) {
        this.closeSession(session, '心跳超时');
        continue;
      }
      if (session.state === 'connected' && now - session.lastUserActivityAt > SESSION_IDLE_TIMEOUT_MS) {
        this.closeSession(session, SESSION_IDLE_REASON);
        continue;
      }
      if (session.state === 'connected' && session.cipher) {
        try {
          this.sendEncrypted(session, LAN_INNER_PING, Buffer.alloc(0));
        } catch { /* ignore */ }
      }
    }
  }

  private closeSession(session: LanSession, reason: string): void {
    if (session.closed) return;
    session.closed = true;
    session.state = 'disconnected';
    this.sessions.delete(session.id);

    for (const incoming of [...session.incomingFiles.values()]) {
      this.abortIncomingFile(session, incoming, reason);
    }
    for (const outgoing of session.outgoingFiles.values()) {
      outgoing.cancelled = true;
    }
    session.outgoingFiles.clear();

    try { session.socket.destroy(); } catch { /* ignore */ }
    this.emitEvent({
      type: 'session_closed',
      sessionId: session.id,
      peerDeviceId: session.peerHello?.deviceId ?? null,
      reason,
    });
  }
}
