import crypto from 'node:crypto';

export const LAN_FRAME_HELLO = 0x01;
export const LAN_FRAME_ENCRYPTED = 0x10;

export const LAN_INNER_PAIR_AUTH = 0x11;
export const LAN_INNER_PING = 0x12;
export const LAN_INNER_PONG = 0x13;
export const LAN_INNER_APP_JSON = 0x20;
export const LAN_INNER_FILE_META = 0x30;
export const LAN_INNER_FILE_CHUNK = 0x31;
export const LAN_INNER_FILE_END = 0x32;
export const LAN_INNER_FILE_CANCEL = 0x33;

export const LAN_MAX_FRAME_BYTES = 16 * 1024 * 1024;
export const LAN_FILE_CHUNK_BYTES = 64 * 1024;
const P256_COORD_BYTES = 32;
const P256_UNCOMPRESSED_BYTES = 65;

export interface LanKeyPair {
  privateKeyBase64: string;
  publicKeyBase64: string;
  privateKeyRaw: Buffer;
  publicKeyRaw: Buffer;
}

export interface LanHelloMessage {
  v: 1;
  deviceId: string;
  deviceName: string;
  platform: string;
  appVersion: string;
  identityPubKey: string;
  ephemeralPubKey: string;
  nonce: string;
}

export interface LanDerivedSessionKeys {
  encryptKey: Buffer;
  decryptKey: Buffer;
  pairingCode: string;
  peerFingerprint: string;
  transcriptHash: Buffer;
}

export interface LanDecodedFrame {
  type: number;
  body: Buffer;
}

function leftPad32(bytes: Buffer): Buffer {
  if (bytes.length === P256_COORD_BYTES) return bytes;
  if (bytes.length > P256_COORD_BYTES) {
    throw new Error(`P-256 坐标长度异常：${bytes.length}`);
  }
  const padded = Buffer.alloc(P256_COORD_BYTES);
  bytes.copy(padded, P256_COORD_BYTES - bytes.length);
  return padded;
}

export function generateP256KeyPair(): LanKeyPair {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const privateKeyRaw = leftPad32(ecdh.getPrivateKey());
  const publicKeyRaw = ecdh.getPublicKey(null, 'uncompressed');
  if (publicKeyRaw.length !== P256_UNCOMPRESSED_BYTES || publicKeyRaw[0] !== 0x04) {
    throw new Error('生成的 P-256 公钥格式无效');
  }
  return {
    privateKeyBase64: privateKeyRaw.toString('base64'),
    publicKeyBase64: publicKeyRaw.toString('base64'),
    privateKeyRaw,
    publicKeyRaw,
  };
}

export function loadP256KeyPair(privateKeyBase64: string, publicKeyBase64: string): LanKeyPair {
  const privateKeyRaw = Buffer.from(privateKeyBase64, 'base64');
  const publicKeyRaw = Buffer.from(publicKeyBase64, 'base64');
  if (privateKeyRaw.length !== P256_COORD_BYTES) {
    throw new Error('身份私钥必须是 32 字节 P-256 标量');
  }
  if (publicKeyRaw.length !== P256_UNCOMPRESSED_BYTES || publicKeyRaw[0] !== 0x04) {
    throw new Error('身份公钥必须是 65 字节未压缩 X9.63 P-256 公钥');
  }
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(privateKeyRaw);
  const derivedPub = ecdh.getPublicKey(null, 'uncompressed');
  if (!crypto.timingSafeEqual(derivedPub, publicKeyRaw)) {
    throw new Error('身份公私钥不匹配');
  }
  return {
    privateKeyBase64,
    publicKeyBase64,
    privateKeyRaw,
    publicKeyRaw,
  };
}

export function fingerprintForPublicKey(publicKeyBase64: string): string {
  const publicKeyRaw = Buffer.from(publicKeyBase64, 'base64');
  return crypto.createHash('sha256').update(publicKeyRaw).digest('hex');
}

export function createNonceBase64(): string {
  return crypto.randomBytes(32).toString('base64');
}

function canonicalHelloBytes(hello: LanHelloMessage): Buffer {
  return Buffer.from(
    `${hello.deviceId}|${hello.identityPubKey}|${hello.ephemeralPubKey}|${hello.nonce}`,
    'utf8',
  );
}

function computeSharedSecret(privateKeyRaw: Buffer, peerPublicKeyBase64: string): Buffer {
  const peerPub = Buffer.from(peerPublicKeyBase64, 'base64');
  if (peerPub.length !== P256_UNCOMPRESSED_BYTES || peerPub[0] !== 0x04) {
    throw new Error('对端 P-256 公钥格式无效');
  }
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(privateKeyRaw);
  return leftPad32(ecdh.computeSecret(peerPub));
}

export function hkdfSha256(ikm: Buffer, salt: Buffer, info: string, length: number): Buffer {
  return Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from(info, 'utf8'), length));
}

export function deriveSessionKeys(input: {
  isInitiator: boolean;
  localIdentity: LanKeyPair;
  localEphemeral: LanKeyPair;
  initiatorHello: LanHelloMessage;
  responderHello: LanHelloMessage;
}): LanDerivedSessionKeys {
  const peerHello = input.isInitiator ? input.responderHello : input.initiatorHello;
  const ssEph = computeSharedSecret(input.localEphemeral.privateKeyRaw, peerHello.ephemeralPubKey);
  const ssId = computeSharedSecret(input.localIdentity.privateKeyRaw, peerHello.identityPubKey);
  const ikm = Buffer.concat([ssEph, ssId]);

  const transcriptHash = crypto
    .createHash('sha256')
    .update(canonicalHelloBytes(input.initiatorHello))
    .update(canonicalHelloBytes(input.responderHello))
    .digest();

  const keyI2R = hkdfSha256(ikm, transcriptHash, 'stillalive-lan-v1-i2r', 32);
  const keyR2I = hkdfSha256(ikm, transcriptHash, 'stillalive-lan-v1-r2i', 32);
  const sasBytes = hkdfSha256(ikm, transcriptHash, 'stillalive-lan-v1-sas', 4);
  const sasNumber = sasBytes.readUInt32BE(0) % 1_000_000;
  const pairingCode = String(sasNumber).padStart(6, '0');

  return {
    encryptKey: input.isInitiator ? keyI2R : keyR2I,
    decryptKey: input.isInitiator ? keyR2I : keyI2R,
    pairingCode,
    peerFingerprint: fingerprintForPublicKey(peerHello.identityPubKey),
    transcriptHash,
  };
}

function makeCounterIv(counter: bigint): Buffer {
  const iv = Buffer.alloc(12);
  iv.writeBigUInt64BE(counter, 4);
  return iv;
}

export class LanCipher {
  private readonly encryptKey: Buffer;
  private readonly decryptKey: Buffer;
  private sendCounter = 0n;
  private receiveCounter = 0n;

  constructor(encryptKey: Buffer, decryptKey: Buffer) {
    this.encryptKey = encryptKey;
    this.decryptKey = decryptKey;
  }

  encrypt(innerType: number, innerPayload: Buffer): Buffer {
    this.sendCounter += 1n;
    const iv = makeCounterIv(this.sendCounter);
    const plaintext = Buffer.allocUnsafe(1 + innerPayload.length);
    plaintext[0] = innerType & 0xff;
    innerPayload.copy(plaintext, 1);

    const cipher = crypto.createCipheriv('aes-256-gcm', this.encryptKey, iv);
    cipher.setAAD(iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([iv, ciphertext, tag]);
  }

  decrypt(body: Buffer): { innerType: number; payload: Buffer } {
    if (body.length < 12 + 16 + 1) {
      throw new Error('加密帧长度不足');
    }
    const iv = body.subarray(0, 12);
    if (iv.readUInt32BE(0) !== 0) {
      throw new Error('加密帧 IV 前缀无效');
    }
    const counter = iv.readBigUInt64BE(4);
    if (counter <= this.receiveCounter) {
      throw new Error('检测到重放或乱序加密帧');
    }
    const tag = body.subarray(body.length - 16);
    const ciphertext = body.subarray(12, body.length - 16);

    const decipher = crypto.createDecipheriv('aes-256-gcm', this.decryptKey, iv);
    decipher.setAAD(iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    if (plaintext.length < 1) {
      throw new Error('解密后的帧内容为空');
    }
    this.receiveCounter = counter;
    return { innerType: plaintext[0]!, payload: plaintext.subarray(1) };
  }
}

export function encodeFrame(frameType: number, body: Buffer): Buffer {
  const length = 1 + body.length;
  if (length > LAN_MAX_FRAME_BYTES) {
    throw new Error(`帧体积超过上限：${length}`);
  }
  const frame = Buffer.allocUnsafe(4 + length);
  frame.writeUInt32BE(length, 0);
  frame[4] = frameType & 0xff;
  body.copy(frame, 5);
  return frame;
}

export class LanFrameDecoder {
  private buffer: Buffer = Buffer.alloc(0);

  push(chunk: Buffer): LanDecodedFrame[] {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : Buffer.from(chunk);
    const frames: LanDecodedFrame[] = [];
    while (this.buffer.length >= 4) {
      const length = this.buffer.readUInt32BE(0);
      if (length < 1 || length > LAN_MAX_FRAME_BYTES) {
        throw new Error(`收到非法帧长度：${length}`);
      }
      if (this.buffer.length < 4 + length) break;
      const type = this.buffer[4]!;
      const body = Buffer.from(this.buffer.subarray(5, 4 + length));
      this.buffer = this.buffer.subarray(4 + length);
      frames.push({ type, body });
    }
    return frames;
  }

  reset(): void {
    this.buffer = Buffer.alloc(0);
  }
}
