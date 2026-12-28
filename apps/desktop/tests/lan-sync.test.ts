import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LanSessionInfo, LanTransportEvent } from '@still-alive/types';
import {
  createNonceBase64,
  deriveSessionKeys,
  encodeFrame,
  generateP256KeyPair,
  LanCipher,
  LanFrameDecoder,
  loadP256KeyPair,
} from '../src/main/lan-crypto';
import { LanSyncService, type LanPathResolver } from '../src/main/lan-sync';

function createTempResolver(root: string): LanPathResolver {
  const documentDir = path.join(root, 'document');
  const cacheDir = path.join(root, 'cache');
  fs.mkdirSync(documentDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });
  return {
    getRootDir: (kind) => (kind === 'document' ? documentDir : cacheDir),
    resolveUriToPath: (uri) => {
      if (uri.startsWith('stillalive-data://document/')) {
        return path.join(documentDir, decodeURIComponent(uri.slice('stillalive-data://document/'.length)));
      }
      if (uri.startsWith('stillalive-data://cache/')) {
        return path.join(cacheDir, decodeURIComponent(uri.slice('stillalive-data://cache/'.length)));
      }
      return uri;
    },
    pathToUri: (kind, absolutePath) => {
      const base = kind === 'document' ? documentDir : cacheDir;
      const rel = path.relative(base, absolutePath).split(path.sep).map(encodeURIComponent).join('/');
      return `stillalive-data://${kind}/${rel}`;
    },
  };
}

function waitFor<T>(
  events: LanTransportEvent[],
  predicate: (event: LanTransportEvent) => T | null,
  timeoutMs = 5_000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      for (const ev of events) {
        const matched = predicate(ev);
        if (matched !== null) {
          resolve(matched);
          return;
        }
      }
      if (Date.now() - start > timeoutMs) {
        reject(new Error(`Timed out waiting for event; saw ${events.map((e) => e.type).join(', ')}`));
        return;
      }
      setTimeout(check, 20);
    };
    check();
  });
}

const cleanupDirs: string[] = [];
const cleanupServices: LanSyncService[] = [];

afterEach(async () => {
  while (cleanupServices.length) {
    await cleanupServices.pop()!.stop();
  }
  while (cleanupDirs.length) {
    fs.rmSync(cleanupDirs.pop()!, { recursive: true, force: true });
  }
});

describe('lan-crypto', () => {
  it('generates and reloads P-256 keys, derives identical SAS and mirrored AEAD keys', () => {
    const idA = loadP256KeyPair(...(() => { const k = generateP256KeyPair(); return [k.privateKeyBase64, k.publicKeyBase64] as const; })());
    const idB = generateP256KeyPair();
    const ephA = generateP256KeyPair();
    const ephB = generateP256KeyPair();

    const helloA = {
      v: 1 as const,
      deviceId: 'dev_a',
      deviceName: 'A',
      platform: 'macos',
      appVersion: '1.0.0',
      identityPubKey: idA.publicKeyBase64,
      ephemeralPubKey: ephA.publicKeyBase64,
      nonce: createNonceBase64(),
    };
    const helloB = {
      v: 1 as const,
      deviceId: 'dev_b',
      deviceName: 'B',
      platform: 'android',
      appVersion: '1.0.0',
      identityPubKey: idB.publicKeyBase64,
      ephemeralPubKey: ephB.publicKeyBase64,
      nonce: createNonceBase64(),
    };

    const keysA = deriveSessionKeys({ isInitiator: true, localIdentity: idA, localEphemeral: ephA, initiatorHello: helloA, responderHello: helloB });
    const keysB = deriveSessionKeys({ isInitiator: false, localIdentity: idB, localEphemeral: ephB, initiatorHello: helloA, responderHello: helloB });

    expect(keysA.pairingCode).toMatch(/^\d{6}$/);
    expect(keysA.pairingCode).toBe(keysB.pairingCode);
    expect(keysA.encryptKey.equals(keysB.decryptKey)).toBe(true);
    expect(keysA.decryptKey.equals(keysB.encryptKey)).toBe(true);

    const cipherA = new LanCipher(keysA.encryptKey, keysA.decryptKey);
    const cipherB = new LanCipher(keysB.encryptKey, keysB.decryptKey);

    const frame1 = cipherA.encrypt(0x20, Buffer.from('hello world', 'utf8'));
    const dec1 = cipherB.decrypt(frame1);
    expect(dec1.innerType).toBe(0x20);
    expect(dec1.payload.toString('utf8')).toBe('hello world');

    // Replay rejected
    expect(() => cipherB.decrypt(frame1)).toThrow(/重放/);

    // Tampering rejected
    const tampered = Buffer.from(cipherA.encrypt(0x20, Buffer.from('secret', 'utf8')));
    tampered[tampered.length - 1] ^= 0x01;
    expect(() => cipherB.decrypt(tampered)).toThrow();
  });

  it('decodes fragmented TCP frames', () => {
    const decoder = new LanFrameDecoder();
    const combined = Buffer.concat([encodeFrame(0x01, Buffer.from('abc')), encodeFrame(0x10, Buffer.from('defgh'))]);
    expect(decoder.push(combined.subarray(0, 3))).toEqual([]);
    const out = decoder.push(combined.subarray(3, 12));
    expect(out.length).toBe(1);
    expect(out[0].type).toBe(0x01);
    expect(out[0].body.toString('utf8')).toBe('abc');
    const out2 = decoder.push(combined.subarray(12));
    expect(out2.length).toBe(1);
    expect(out2[0].type).toBe(0x10);
    expect(out2[0].body.toString('utf8')).toBe('defgh');
  });
});

describe('LanSyncService TCP integration', () => {
  it('pairs with matching 6-digit SAS, exchanges JSON, streams >200KB file, reconnects silently when trusted', async () => {
    const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'stillalive-lan-a-'));
    const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'stillalive-lan-b-'));
    cleanupDirs.push(dirA, dirB);

    const resolverA = createTempResolver(dirA);
    const resolverB = createTempResolver(dirB);
    const eventsA: LanTransportEvent[] = [];
    const eventsB: LanTransportEvent[] = [];

    const serviceA = new LanSyncService(resolverA, (ev) => eventsA.push(ev));
    const serviceB = new LanSyncService(resolverB, (ev) => eventsB.push(ev));
    cleanupServices.push(serviceA, serviceB);

    const keyA = LanSyncService.generateIdentityKeyPair();
    const keyB = LanSyncService.generateIdentityKeyPair();

    await serviceA.start({
      deviceId: 'dev_a',
      deviceName: 'Alice Mac',
      platform: 'macos',
      appVersion: '1.0.0',
      identityPrivateKeyBase64: keyA.privateKeyBase64,
      identityPublicKeyBase64: keyA.publicKeyBase64,
      trustedDevices: {},
    });
    const nodeB = await serviceB.start({
      deviceId: 'dev_b',
      deviceName: 'Bob Mac',
      platform: 'macos',
      appVersion: '1.0.0',
      identityPrivateKeyBase64: keyB.privateKeyBase64,
      identityPublicKeyBase64: keyB.publicKeyBase64,
      trustedDevices: {},
    });

    await serviceA.connect('127.0.0.1', nodeB.port);

    const pairA = await waitFor<LanSessionInfo>(eventsA, (e) => e.type === 'session_state' && e.session.state === 'pairing_outgoing' ? e.session : null);
    const pairB = await waitFor<LanSessionInfo>(eventsB, (e) => e.type === 'session_state' && e.session.state === 'pairing_incoming' ? e.session : null);
    expect(pairA.pairingCode).toBe(pairB.pairingCode);

    serviceB.respondPairing(pairB.sessionId, true, true);
    const connA = await waitFor<LanSessionInfo>(eventsA, (e) => e.type === 'session_state' && e.session.state === 'connected' ? e.session : null);
    const connB = await waitFor<LanSessionInfo>(eventsB, (e) => e.type === 'session_state' && e.session.state === 'connected' ? e.session : null);

    // Encrypted JSON round-trip
    serviceA.sendJson(connA.sessionId, JSON.stringify({ type: 'chat_text', id: 'm1', text: '你好局域网' }));
    const rxJson = await waitFor<string>(eventsB, (e) => e.type === 'json_received' ? e.payload : null);
    expect(JSON.parse(rxJson).text).toBe('你好局域网');

    // Streaming file > 200 KB with SHA-256 verification
    const payloadBytes = crypto.randomBytes(240 * 1024);
    const srcPath = path.join(resolverA.getRootDir('document'), 'sample.bin');
    fs.writeFileSync(srcPath, payloadBytes);
    const expectedSha = crypto.createHash('sha256').update(payloadBytes).digest('hex');

    await serviceA.sendFile({
      sessionId: connA.sessionId,
      transferId: 'tx_1',
      fileUri: resolverA.pathToUri('document', srcPath),
      fileName: 'sample.bin',
      mimeType: 'application/octet-stream',
      purpose: 'file',
    });

    const received = await waitFor(eventsB, (e) => e.type === 'file_received' && e.transferId === 'tx_1' ? e : null);
    expect(received.sha256).toBe(expectedSha);
    expect(received.sizeBytes).toBe(payloadBytes.length);
    const receivedPath = resolverB.resolveUriToPath(received.localUri);
    expect(fs.readFileSync(receivedPath).equals(payloadBytes)).toBe(true);

    // Disconnect and reconnect silently via learned trust
    serviceA.disconnect(connA.sessionId);
    await waitFor(eventsB, (e) => e.type === 'session_closed' && e.sessionId === connB.sessionId ? true : null);

    eventsA.length = 0;
    eventsB.length = 0;
    await serviceA.connect('127.0.0.1', nodeB.port);
    const silentConnA = await waitFor<LanSessionInfo>(eventsA, (e) => e.type === 'session_state' && e.session.state === 'connected' ? e.session : null);
    const silentConnB = await waitFor<LanSessionInfo>(eventsB, (e) => e.type === 'session_state' && e.session.state === 'connected' ? e.session : null);
    expect(silentConnA.state).toBe('connected');
    expect(silentConnB.state).toBe('connected');
  });

  it('rejects pairing cleanly', async () => {
    const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'stillalive-lan-ra-'));
    const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'stillalive-lan-rb-'));
    cleanupDirs.push(dirA, dirB);
    const eventsA: LanTransportEvent[] = [];
    const eventsB: LanTransportEvent[] = [];
    const serviceA = new LanSyncService(createTempResolver(dirA), (ev) => eventsA.push(ev));
    const serviceB = new LanSyncService(createTempResolver(dirB), (ev) => eventsB.push(ev));
    cleanupServices.push(serviceA, serviceB);

    const keyA = LanSyncService.generateIdentityKeyPair();
    const keyB = LanSyncService.generateIdentityKeyPair();
    await serviceA.start({ deviceId: 'dev_ra', deviceName: 'A', platform: 'macos', appVersion: '1.0.0', identityPrivateKeyBase64: keyA.privateKeyBase64, identityPublicKeyBase64: keyA.publicKeyBase64, trustedDevices: {} });
    const nodeB = await serviceB.start({ deviceId: 'dev_rb', deviceName: 'B', platform: 'macos', appVersion: '1.0.0', identityPrivateKeyBase64: keyB.privateKeyBase64, identityPublicKeyBase64: keyB.publicKeyBase64, trustedDevices: {} });

    await serviceA.connect('127.0.0.1', nodeB.port);
    const pairB = await waitFor<LanSessionInfo>(eventsB, (e) => e.type === 'session_state' && e.session.state === 'pairing_incoming' ? e.session : null);
    serviceB.respondPairing(pairB.sessionId, false, false);
    const closedA = await waitFor(eventsA, (e) => e.type === 'session_closed' ? e : null);
    expect(closedA.reason).toContain('拒绝');
  });

  it('emits updated node_state when local IPv4 changes during refreshDiscovery', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stillalive-lan-ip-'));
    cleanupDirs.push(dir);
    const events: LanTransportEvent[] = [];
    const service = new LanSyncService(createTempResolver(dir), (ev) => events.push(ev));
    cleanupServices.push(service);

    const key = LanSyncService.generateIdentityKeyPair();
    const ifaceSpy = vi.spyOn(os, 'networkInterfaces');
    try {
      ifaceSpy.mockReturnValue({
        en0: [{ address: '192.168.1.10', netmask: '255.255.255.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: '192.168.1.10/24' }],
      });
      const initial = await service.start({
        deviceId: 'dev_ip',
        deviceName: 'IP Watch',
        platform: 'macos',
        appVersion: '1.0.0',
        identityPrivateKeyBase64: key.privateKeyBase64,
        identityPublicKeyBase64: key.publicKeyBase64,
        trustedDevices: {},
      });
      expect(initial.addresses).toEqual(['192.168.1.10']);

      events.length = 0;
      ifaceSpy.mockReturnValue({
        en0: [{ address: '10.0.0.42', netmask: '255.255.255.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: '10.0.0.42/24' }],
      });
      service.refreshDiscovery();

      const updated = await waitFor(events, (e) => (e.type === 'node_state' ? e.node : null));
      expect(updated.addresses).toEqual(['10.0.0.42']);
    } finally {
      ifaceSpy.mockRestore();
    }
  });
});
