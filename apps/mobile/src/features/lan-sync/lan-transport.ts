import { requireOptionalNativeModule } from 'expo-modules-core';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import type {
  DesktopLanBridge,
  LanNodeInfo,
  LanPlatform,
  LanSendFileRequest,
  LanSessionInfo,
  LanStartConfig,
  LanTransportEvent,
} from '@still-alive/types';
import { getDesktopBridge } from '../../infrastructure/platform/desktop/desktop-bridge';

interface NativeLanSyncModule {
  generateIdentityKeyPairAsync(): Promise<{ privateKeyBase64: string; publicKeyBase64: string }>;
  startAsync(config: LanStartConfig): Promise<LanNodeInfo>;
  stopAsync(): Promise<void>;
  getNodeInfoAsync(): Promise<LanNodeInfo | null>;
  getSessionsAsync(): Promise<LanSessionInfo[]>;
  refreshDiscoveryAsync(): Promise<void>;
  connectAsync(host: string, port: number): Promise<void>;
  respondPairingAsync(sessionId: string, accept: boolean, trust: boolean): Promise<void>;
  disconnectAsync(sessionId: string): Promise<void>;
  sendJsonAsync(sessionId: string, payload: string): Promise<void>;
  sendFileAsync(request: LanSendFileRequest): Promise<void>;
  cancelTransferAsync(sessionId: string, transferId: string): Promise<void>;
  setTrustedDevicesAsync(trustedDevices: Record<string, string>): Promise<void>;
  addListener(eventName: 'onLanEvent', listener: (event: LanTransportEvent) => void): { remove(): void };
}

const nativeLanSync = requireOptionalNativeModule<NativeLanSyncModule>('StillAliveLanSync');

const DEVICE_ID_KEY = 'stillalive.lan.deviceId.v1';
const IDENTITY_PRIV_KEY = 'stillalive.lan.identityPriv.v1';
const IDENTITY_PUB_KEY = 'stillalive.lan.identityPub.v1';

export interface LanIdentityCredentials {
  deviceId: string;
  privateKeyBase64: string;
  publicKeyBase64: string;
}

export function isLanTransportAvailable(): boolean {
  return Boolean(getDesktopBridge()?.lan || nativeLanSync);
}

export function currentLanPlatform(): LanPlatform {
  const desktop = getDesktopBridge();
  if (desktop) {
    if (desktop.app.platform === 'darwin') return 'macos';
    if (desktop.app.platform === 'win32') return 'windows';
    if (desktop.app.platform === 'linux') return 'linux';
    return 'unknown';
  }
  if (Platform.OS === 'ios') return 'ios';
  if (Platform.OS === 'android') return 'android';
  return 'unknown';
}

export function defaultDeviceName(preferredNickname: string): string {
  const trimmed = preferredNickname.trim();
  const pf = currentLanPlatform();
  const suffix = pf === 'ios' ? 'iPhone'
    : pf === 'android' ? 'Android'
      : pf === 'macos' ? 'Mac'
        : pf === 'windows' ? 'Windows'
          : pf === 'linux' ? 'Linux'
            : '设备';
  return trimmed ? `${trimmed}的${suffix}` : `仍在 ${suffix}`;
}

export function createLanTransportAdapter(): DesktopLanBridge | null {
  const desktop = getDesktopBridge()?.lan;
  if (desktop) return desktop;
  if (!nativeLanSync) return null;
  const mod = nativeLanSync;
  return {
    generateIdentityKeyPair: () => mod.generateIdentityKeyPairAsync(),
    start: (config) => mod.startAsync(config),
    stop: () => mod.stopAsync(),
    getNodeInfo: () => mod.getNodeInfoAsync(),
    getSessions: () => mod.getSessionsAsync(),
    refreshDiscovery: () => mod.refreshDiscoveryAsync(),
    connect: (host, port) => mod.connectAsync(host, port),
    respondPairing: (sessionId, accept, trust) => mod.respondPairingAsync(sessionId, accept, trust),
    disconnect: (sessionId) => mod.disconnectAsync(sessionId),
    sendJson: (sessionId, payload) => mod.sendJsonAsync(sessionId, payload),
    sendFile: (request) => mod.sendFileAsync(request),
    cancelTransfer: (sessionId, transferId) => mod.cancelTransferAsync(sessionId, transferId),
    setTrustedDevices: (trustedDevices) => mod.setTrustedDevicesAsync(trustedDevices),
    onEvent: (listener) => {
      const sub = mod.addListener('onLanEvent', listener);
      return () => sub.remove();
    },
  };
}

async function readSecret(key: string): Promise<string | null> {
  const desktop = getDesktopBridge();
  if (desktop) return desktop.secure.get(key);
  return SecureStore.getItemAsync(key);
}

async function writeSecret(key: string, value: string): Promise<void> {
  const desktop = getDesktopBridge();
  if (desktop) {
    await desktop.secure.set(key, value);
    return;
  }
  await SecureStore.setItemAsync(key, value);
}

function createDeviceId(): string {
  const bytes = Crypto.getRandomBytes(16);
  return `dev_${bytesToHex(bytes)}`;
}

export async function loadOrCreateLanIdentity(adapter: DesktopLanBridge): Promise<LanIdentityCredentials> {
  let deviceId = await readSecret(DEVICE_ID_KEY).catch(() => null);
  let privateKeyBase64 = await readSecret(IDENTITY_PRIV_KEY).catch(() => null);
  let publicKeyBase64 = await readSecret(IDENTITY_PUB_KEY).catch(() => null);

  if (!deviceId) {
    deviceId = createDeviceId();
    await writeSecret(DEVICE_ID_KEY, deviceId);
  }
  if (!privateKeyBase64 || !publicKeyBase64) {
    const pair = await adapter.generateIdentityKeyPair();
    privateKeyBase64 = pair.privateKeyBase64;
    publicKeyBase64 = pair.publicKeyBase64;
    await writeSecret(IDENTITY_PRIV_KEY, privateKeyBase64);
    await writeSecret(IDENTITY_PUB_KEY, publicKeyBase64);
  }
  return { deviceId, privateKeyBase64, publicKeyBase64 };
}

export function createLanTransferId(): string {
  return `tx_${Date.now()}_${bytesToHex(Crypto.getRandomBytes(6))}`;
}

export { hexToBytes };
