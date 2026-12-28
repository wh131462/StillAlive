import dgram from 'node:dgram';
import os from 'node:os';
import type { LanDiscoveredPeer, LanPlatform } from '@still-alive/types';

export const LAN_SERVICE_TYPE = '_stillalive._tcp.local';
export const LAN_MDNS_ADDRESS = '224.0.0.251';
export const LAN_MDNS_PORT = 5353;
export const LAN_BEACON_PORT = 42425;
const LAN_BEACON_MAGIC = 'STILLALIVE_LAN_V1';
const PEER_TTL_MS = 30_000;
const ANNOUNCE_INTERVAL_MS = 8_000;
const DNS_TYPE_A = 1;
const DNS_TYPE_PTR = 12;
const DNS_TYPE_TXT = 16;
const DNS_TYPE_SRV = 33;
const DNS_CLASS_IN = 1;
const DNS_CLASS_FLUSH = 0x8001;

export interface LanDiscoveryConfig {
  deviceId: string;
  deviceName: string;
  platform: LanPlatform;
  appVersion: string;
  port: number;
  onPeerDiscovered: (peer: LanDiscoveredPeer) => void;
  onPeerLost: (deviceId: string) => void;
}

interface TrackedPeer {
  peer: LanDiscoveredPeer;
  lastSeenMs: number;
}

export function listLocalLanIPv4Addresses(): string[] {
  const interfaces = os.networkInterfaces();
  const addresses: string[] = [];
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      if (entry.address.startsWith('169.254.')) continue;
      if (!addresses.includes(entry.address)) addresses.push(entry.address);
    }
  }
  return addresses;
}

function broadcastAddresses(): string[] {
  const interfaces = os.networkInterfaces();
  const targets = new Set<string>(['255.255.255.255']);
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family !== 'IPv4' || entry.internal || !entry.netmask) continue;
      if (entry.address.startsWith('169.254.')) continue;
      const ipParts = entry.address.split('.').map(Number);
      const maskParts = entry.netmask.split('.').map(Number);
      if (ipParts.length === 4 && maskParts.length === 4) {
        const bcast = ipParts.map((part, index) => (part | (~(maskParts[index] ?? 0) & 0xff)) >>> 0).join('.');
        targets.add(bcast);
      }
    }
  }
  return [...targets];
}

function encodeDnsName(name: string): Buffer {
  const labels = name.replace(/\.$/, '').split('.').filter(Boolean);
  const parts: Buffer[] = [];
  for (const label of labels) {
    const bytes = Buffer.from(label, 'utf8');
    if (bytes.length > 63) throw new Error(`DNS 标签过长：${label}`);
    parts.push(Buffer.from([bytes.length]), bytes);
  }
  parts.push(Buffer.from([0]));
  return Buffer.concat(parts);
}

function readDnsName(packet: Buffer, startOffset: number): { name: string; nextOffset: number } | null {
  const labels: string[] = [];
  let offset = startOffset;
  let nextOffset = -1;
  let jumps = 0;

  while (offset < packet.length) {
    if (jumps > 16) return null;
    const len = packet[offset] ?? 0;
    if (len === 0) {
      if (nextOffset < 0) nextOffset = offset + 1;
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      if (offset + 1 >= packet.length) return null;
      if (nextOffset < 0) nextOffset = offset + 2;
      offset = ((len & 0x3f) << 8) | (packet[offset + 1] ?? 0);
      jumps += 1;
      continue;
    }
    if (offset + 1 + len > packet.length) return null;
    labels.push(packet.subarray(offset + 1, offset + 1 + len).toString('utf8'));
    offset += 1 + len;
  }

  return { name: labels.join('.').toLowerCase(), nextOffset: nextOffset < 0 ? offset : nextOffset };
}

function encodeResourceRecord(name: string, type: number, klass: number, ttl: number, rdata: Buffer): Buffer {
  const header = Buffer.allocUnsafe(10);
  header.writeUInt16BE(type, 0);
  header.writeUInt16BE(klass, 2);
  header.writeUInt32BE(ttl, 4);
  header.writeUInt16BE(rdata.length, 8);
  return Buffer.concat([encodeDnsName(name), header, rdata]);
}

function encodeTxtRdata(entries: Record<string, string>): Buffer {
  const chunks: Buffer[] = [];
  for (const [key, value] of Object.entries(entries)) {
    const raw = Buffer.from(`${key}=${value}`, 'utf8').subarray(0, 255);
    chunks.push(Buffer.from([raw.length]), raw);
  }
  return Buffer.concat(chunks);
}

function parseTxtRdata(rdata: Buffer): Record<string, string> {
  const result: Record<string, string> = {};
  let offset = 0;
  while (offset < rdata.length) {
    const len = rdata[offset] ?? 0;
    offset += 1;
    if (offset + len > rdata.length) break;
    const item = rdata.subarray(offset, offset + len).toString('utf8');
    offset += len;
    const sep = item.indexOf('=');
    if (sep > 0) result[item.slice(0, sep)] = item.slice(sep + 1);
  }
  return result;
}

function normalizePlatform(value: string | undefined): LanPlatform {
  if (value === 'ios' || value === 'android' || value === 'macos' || value === 'windows' || value === 'linux') {
    return value;
  }
  return 'unknown';
}

function safeDnsLabel(value: string): string {
  const cleaned = value.replace(/[^a-zA-Z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return (cleaned || 'device').slice(0, 48);
}

export class LanDiscoveryService {
  private config: LanDiscoveryConfig;
  private mdnsSocket: dgram.Socket | null = null;
  private beaconSocket: dgram.Socket | null = null;
  private announceTimer: NodeJS.Timeout | null = null;
  private pruneTimer: NodeJS.Timeout | null = null;
  private readonly peers = new Map<string, TrackedPeer>();
  private running = false;
  private rebuildingMdns = false;

  constructor(config: LanDiscoveryConfig) {
    this.config = config;
  }

  private get instanceName(): string {
    return `stillalive-${safeDnsLabel(this.config.deviceId)}.${LAN_SERVICE_TYPE}`;
  }

  private get hostName(): string {
    return `stillalive-${safeDnsLabel(this.config.deviceId)}.local`;
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    await Promise.all([this.startMdns(), this.startBeacon()]);
    this.announce();
    this.sendQuery();
    this.announceTimer = setInterval(() => this.announce(), ANNOUNCE_INTERVAL_MS);
    this.pruneTimer = setInterval(() => this.pruneExpiredPeers(), 5_000);
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    if (this.announceTimer) {
      clearInterval(this.announceTimer);
      this.announceTimer = null;
    }
    if (this.pruneTimer) {
      clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }
    this.sendGoodbye();
    try { this.mdnsSocket?.close(); } catch { /* ignore */ }
    try { this.beaconSocket?.close(); } catch { /* ignore */ }
    this.mdnsSocket = null;
    this.beaconSocket = null;
    this.peers.clear();
  }

  refresh(): void {
    if (!this.running) return;
    this.announce();
    this.sendQuery();
  }

  async handleNetworkChange(): Promise<void> {
    if (!this.running || this.rebuildingMdns) return;
    this.rebuildingMdns = true;
    try {
      const previous = this.mdnsSocket;
      this.mdnsSocket = null;
      if (previous) {
        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            resolve();
          };
          try {
            previous.close(finish);
          } catch {
            finish();
          }
        });
      }
      if (!this.running) return;
      await this.startMdns();
      if (!this.running) return;
      this.announce();
      this.sendQuery();
    } finally {
      this.rebuildingMdns = false;
    }
  }

  private startMdns(): Promise<void> {
    return new Promise((resolve) => {
      try {
        const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
        socket.on('error', () => {
          if (this.mdnsSocket === socket) this.mdnsSocket = null;
          try { socket.close(); } catch { /* ignore */ }
          resolve();
        });
        socket.on('message', (msg, rinfo) => this.handleMdnsPacket(msg, rinfo.address));
        socket.bind(LAN_MDNS_PORT, () => {
          try {
            socket.setMulticastTTL(255);
            socket.setMulticastLoopback(true);
            const locals = listLocalLanIPv4Addresses();
            if (locals.length === 0) {
              socket.addMembership(LAN_MDNS_ADDRESS);
            } else {
              for (const addr of locals) {
                try { socket.addMembership(LAN_MDNS_ADDRESS, addr); } catch { /* ignore */ }
              }
            }
          } catch {
            // mDNS 多播加入失败时仍保留 UDP 信标发现能力。
          }
          if (!this.running) {
            try { socket.close(); } catch { /* ignore */ }
            resolve();
            return;
          }
          this.mdnsSocket = socket;
          resolve();
        });
      } catch {
        resolve();
      }
    });
  }

  private startBeacon(): Promise<void> {
    return new Promise((resolve) => {
      try {
        const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
        socket.on('error', () => {
          if (this.beaconSocket === socket) this.beaconSocket = null;
          try { socket.close(); } catch { /* ignore */ }
          resolve();
        });
        socket.on('message', (msg, rinfo) => this.handleBeaconPacket(msg, rinfo.address));
        socket.bind(LAN_BEACON_PORT, () => {
          try { socket.setBroadcast(true); } catch { /* ignore */ }
          this.beaconSocket = socket;
          resolve();
        });
      } catch {
        resolve();
      }
    });
  }

  private buildMdnsAnnouncement(ttl: number): Buffer {
    const header = Buffer.alloc(12);
    header.writeUInt16BE(0x8400, 2); // QR + AA
    const answers: Buffer[] = [];
    answers.push(encodeResourceRecord(LAN_SERVICE_TYPE, DNS_TYPE_PTR, DNS_CLASS_IN, ttl, encodeDnsName(this.instanceName)));

    const srvData = Buffer.allocUnsafe(6);
    srvData.writeUInt16BE(0, 0);
    srvData.writeUInt16BE(0, 2);
    srvData.writeUInt16BE(this.config.port, 4);
    answers.push(encodeResourceRecord(this.instanceName, DNS_TYPE_SRV, DNS_CLASS_FLUSH, ttl, Buffer.concat([srvData, encodeDnsName(this.hostName)])));

    const txtData = encodeTxtRdata({
      v: '1',
      id: this.config.deviceId,
      name: this.config.deviceName,
      pf: this.config.platform,
      av: this.config.appVersion,
    });
    answers.push(encodeResourceRecord(this.instanceName, DNS_TYPE_TXT, DNS_CLASS_FLUSH, ttl, txtData));

    for (const ip of listLocalLanIPv4Addresses()) {
      const octets = ip.split('.').map(Number);
      if (octets.length === 4) {
        answers.push(encodeResourceRecord(this.hostName, DNS_TYPE_A, DNS_CLASS_FLUSH, ttl, Buffer.from(octets)));
      }
    }

    header.writeUInt16BE(answers.length, 6);
    return Buffer.concat([header, ...answers]);
  }

  private announce(): void {
    if (this.mdnsSocket) {
      const packet = this.buildMdnsAnnouncement(120);
      try {
        this.mdnsSocket.send(packet, LAN_MDNS_PORT, LAN_MDNS_ADDRESS);
      } catch { /* ignore */ }
    }
    if (this.beaconSocket) {
      const payload = Buffer.from(JSON.stringify({
        magic: LAN_BEACON_MAGIC,
        v: 1,
        id: this.config.deviceId,
        name: this.config.deviceName,
        pf: this.config.platform,
        av: this.config.appVersion,
        port: this.config.port,
      }), 'utf8');
      for (const target of broadcastAddresses()) {
        try {
          this.beaconSocket.send(payload, LAN_BEACON_PORT, target);
        } catch { /* ignore */ }
      }
    }
  }

  private sendGoodbye(): void {
    if (!this.mdnsSocket) return;
    try {
      const packet = this.buildMdnsAnnouncement(0);
      this.mdnsSocket.send(packet, LAN_MDNS_PORT, LAN_MDNS_ADDRESS);
    } catch { /* ignore */ }
  }

  private sendQuery(): void {
    if (this.mdnsSocket) {
      const header = Buffer.alloc(12);
      header.writeUInt16BE(1, 4); // QDCOUNT = 1
      const qname = encodeDnsName(LAN_SERVICE_TYPE);
      const qtail = Buffer.allocUnsafe(4);
      qtail.writeUInt16BE(DNS_TYPE_PTR, 0);
      qtail.writeUInt16BE(DNS_CLASS_IN, 2);
      const packet = Buffer.concat([header, qname, qtail]);
      try {
        this.mdnsSocket.send(packet, LAN_MDNS_PORT, LAN_MDNS_ADDRESS);
      } catch { /* ignore */ }
    }
    if (this.beaconSocket) {
      const probe = Buffer.from(JSON.stringify({ magic: LAN_BEACON_MAGIC, probe: true, id: this.config.deviceId }), 'utf8');
      for (const target of broadcastAddresses()) {
        try {
          this.beaconSocket.send(probe, LAN_BEACON_PORT, target);
        } catch { /* ignore */ }
      }
    }
  }

  private handleBeaconPacket(msg: Buffer, senderIp: string): void {
    if (msg.length > 2048) return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(msg.toString('utf8')) as Record<string, unknown>;
    } catch {
      return;
    }
    if (parsed.magic !== LAN_BEACON_MAGIC) return;
    if (parsed.id === this.config.deviceId) return;
    if (parsed.probe === true) {
      this.announce();
      return;
    }
    const id = typeof parsed.id === 'string' ? parsed.id : '';
    const name = typeof parsed.name === 'string' ? parsed.name : '仍在设备';
    const port = typeof parsed.port === 'number' ? parsed.port : 0;
    if (!id || port <= 0 || port > 65535) return;
    this.upsertPeer({
      deviceId: id,
      deviceName: name,
      platform: normalizePlatform(typeof parsed.pf === 'string' ? parsed.pf : undefined),
      appVersion: typeof parsed.av === 'string' ? parsed.av : '',
      host: senderIp,
      port,
      lastSeenAt: new Date().toISOString(),
    });
  }

  private handleMdnsPacket(msg: Buffer, senderIp: string): void {
    if (msg.length < 12) return;
    const flags = msg.readUInt16BE(2);
    const isResponse = (flags & 0x8000) !== 0;
    const qdCount = msg.readUInt16BE(4);
    const anCount = msg.readUInt16BE(6);
    const nsCount = msg.readUInt16BE(8);
    const arCount = msg.readUInt16BE(10);
    let offset = 12;

    let queriedOurService = false;
    for (let i = 0; i < qdCount; i += 1) {
      const name = readDnsName(msg, offset);
      if (!name || name.nextOffset + 4 > msg.length) return;
      const qtype = msg.readUInt16BE(name.nextOffset);
      offset = name.nextOffset + 4;
      if (name.name === LAN_SERVICE_TYPE && (qtype === DNS_TYPE_PTR || qtype === 255)) {
        queriedOurService = true;
      }
    }

    if (!isResponse) {
      if (queriedOurService) this.announce();
      return;
    }

    const totalRecords = anCount + nsCount + arCount;
    const ptrTargets = new Set<string>();
    const srvByInstance = new Map<string, { target: string; port: number; ttl: number }>();
    const txtByInstance = new Map<string, Record<string, string>>();
    const ipv4ByHost = new Map<string, string>();

    for (let i = 0; i < totalRecords; i += 1) {
      const name = readDnsName(msg, offset);
      if (!name || name.nextOffset + 10 > msg.length) break;
      const type = msg.readUInt16BE(name.nextOffset);
      const ttl = msg.readUInt32BE(name.nextOffset + 4);
      const rdlen = msg.readUInt16BE(name.nextOffset + 8);
      const rdataStart = name.nextOffset + 10;
      if (rdataStart + rdlen > msg.length) break;
      const rdata = msg.subarray(rdataStart, rdataStart + rdlen);
      offset = rdataStart + rdlen;

      if (type === DNS_TYPE_PTR && name.name === LAN_SERVICE_TYPE) {
        const target = readDnsName(msg, rdataStart);
        if (target) ptrTargets.add(target.name);
      } else if (type === DNS_TYPE_SRV) {
        if (rdlen >= 6) {
          const port = rdata.readUInt16BE(4);
          const target = readDnsName(msg, rdataStart + 6);
          if (target) srvByInstance.set(name.name, { target: target.name, port, ttl });
        }
      } else if (type === DNS_TYPE_TXT) {
        txtByInstance.set(name.name, parseTxtRdata(rdata));
      } else if (type === DNS_TYPE_A && rdlen === 4) {
        ipv4ByHost.set(name.name, `${rdata[0]}.${rdata[1]}.${rdata[2]}.${rdata[3]}`);
      }
    }

    const instances = new Set([...ptrTargets, ...srvByInstance.keys()]);
    for (const instance of instances) {
      if (!instance.endsWith(`.${LAN_SERVICE_TYPE}`)) continue;
      const srv = srvByInstance.get(instance);
      const txt = txtByInstance.get(instance);
      const deviceId = txt?.id;
      if (!deviceId || deviceId === this.config.deviceId) continue;
      if (srv && srv.ttl === 0) {
        this.removePeer(deviceId);
        continue;
      }
      if (!srv || srv.port <= 0) continue;
      const host = ipv4ByHost.get(srv.target) ?? senderIp;
      if (!host) continue;
      this.upsertPeer({
        deviceId,
        deviceName: txt?.name || instance.replace(`.${LAN_SERVICE_TYPE}`, ''),
        platform: normalizePlatform(txt?.pf),
        appVersion: txt?.av ?? '',
        host,
        port: srv.port,
        lastSeenAt: new Date().toISOString(),
      });
    }
  }

  private upsertPeer(peer: LanDiscoveredPeer): void {
    this.peers.set(peer.deviceId, { peer, lastSeenMs: Date.now() });
    this.config.onPeerDiscovered(peer);
  }

  private removePeer(deviceId: string): void {
    if (!this.peers.delete(deviceId)) return;
    this.config.onPeerLost(deviceId);
  }

  private pruneExpiredPeers(): void {
    const now = Date.now();
    for (const [deviceId, entry] of this.peers) {
      if (now - entry.lastSeenMs > PEER_TTL_MS) {
        this.removePeer(deviceId);
      }
    }
  }
}
