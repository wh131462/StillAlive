import CryptoKit
import Foundation

enum LanFrameType {
  static let hello: UInt8 = 0x01
  static let encrypted: UInt8 = 0x10

  static let pairAuth: UInt8 = 0x11
  static let ping: UInt8 = 0x12
  static let pong: UInt8 = 0x13
  static let appJson: UInt8 = 0x20
  static let fileMeta: UInt8 = 0x30
  static let fileChunk: UInt8 = 0x31
  static let fileEnd: UInt8 = 0x32
  static let fileCancel: UInt8 = 0x33
}

let lanMaxFrameBytes = 16 * 1024 * 1024
let lanFileChunkBytes = 64 * 1024

struct LanHelloMessage: Codable {
  let v: Int
  let deviceId: String
  let deviceName: String
  let platform: String
  let appVersion: String
  let identityPubKey: String
  let ephemeralPubKey: String
  let nonce: String
}

struct LanKeyPair {
  let privateKey: P256.KeyAgreement.PrivateKey
  let publicKeyBase64: String
  let privateKeyBase64: String

  static func generate() -> LanKeyPair {
    let key = P256.KeyAgreement.PrivateKey()
    let pub = key.publicKey.x963Representation
    return LanKeyPair(
      privateKey: key,
      publicKeyBase64: pub.base64EncodedString(),
      privateKeyBase64: key.rawRepresentation.base64EncodedString()
    )
  }

  static func load(privateKeyBase64: String, publicKeyBase64: String) throws -> LanKeyPair {
    guard let privData = Data(base64Encoded: privateKeyBase64), privData.count == 32 else {
      throw LanError.invalidKey("身份私钥必须是 32 字节 P-256 标量")
    }
    guard let pubData = Data(base64Encoded: publicKeyBase64), pubData.count == 65, pubData[0] == 0x04 else {
      throw LanError.invalidKey("身份公钥必须是 65 字节未压缩 X9.63 P-256 公钥")
    }
    let key = try P256.KeyAgreement.PrivateKey(rawRepresentation: privData)
    guard key.publicKey.x963Representation == pubData else {
      throw LanError.invalidKey("身份公私钥不匹配")
    }
    return LanKeyPair(privateKey: key, publicKeyBase64: publicKeyBase64, privateKeyBase64: privateKeyBase64)
  }
}

enum LanError: LocalizedError {
  case invalidKey(String)
  case protocolError(String)
  case cryptoError(String)
  case transferError(String)

  var errorDescription: String? {
    switch self {
    case .invalidKey(let msg), .protocolError(let msg), .cryptoError(let msg), .transferError(let msg):
      return msg
    }
  }
}

struct LanDerivedKeys {
  let encryptKey: SymmetricKey
  let decryptKey: SymmetricKey
  let pairingCode: String
  let peerFingerprint: String
}

enum LanCrypto {
  static func fingerprint(forPublicKeyBase64 base64: String) -> String {
    guard let data = Data(base64Encoded: base64) else { return "" }
    return SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
  }

  static func randomNonceBase64() -> String {
    var bytes = [UInt8](repeating: 0, count: 32)
    _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
    return Data(bytes).base64EncodedString()
  }

  static func sha256Hex(of data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
  }

  static func sha256Hex(ofFile url: URL) throws -> (size: Int64, hex: String) {
    let handle = try FileHandle(forReadingFrom: url)
    defer { try? handle.close() }
    var hasher = SHA256()
    var total: Int64 = 0
    while true {
      let chunk = try handle.read(upToCount: 256 * 1024) ?? Data()
      if chunk.isEmpty { break }
      hasher.update(data: chunk)
      total += Int64(chunk.count)
    }
    let hex = hasher.finalize().map { String(format: "%02x", $0) }.joined()
    return (total, hex)
  }

  static func deriveSessionKeys(
    isInitiator: Bool,
    localIdentity: LanKeyPair,
    localEphemeral: LanKeyPair,
    initiatorHello: LanHelloMessage,
    responderHello: LanHelloMessage
  ) throws -> LanDerivedKeys {
    let peerHello = isInitiator ? responderHello : initiatorHello
    guard let peerEphData = Data(base64Encoded: peerHello.ephemeralPubKey), peerEphData.count == 65,
          let peerIdData = Data(base64Encoded: peerHello.identityPubKey), peerIdData.count == 65 else {
      throw LanError.invalidKey("对端公钥格式无效")
    }
    let peerEphPub = try P256.KeyAgreement.PublicKey(x963Representation: peerEphData)
    let peerIdPub = try P256.KeyAgreement.PublicKey(x963Representation: peerIdData)

    let ssEph = try localEphemeral.privateKey.sharedSecretFromKeyAgreement(with: peerEphPub)
    let ssId = try localIdentity.privateKey.sharedSecretFromKeyAgreement(with: peerIdPub)

    var ikm = Data()
    ssEph.withUnsafeBytes { ikm.append(contentsOf: $0) }
    ssId.withUnsafeBytes { ikm.append(contentsOf: $0) }

    var hasher = SHA256()
    hasher.update(data: canonicalHello(initiatorHello))
    hasher.update(data: canonicalHello(responderHello))
    let transcript = Data(hasher.finalize())

    let ikmKey = SymmetricKey(data: ikm)
    let keyI2R = HKDF<SHA256>.deriveKey(
      inputKeyMaterial: ikmKey,
      salt: transcript,
      info: Data("stillalive-lan-v1-i2r".utf8),
      outputByteCount: 32
    )
    let keyR2I = HKDF<SHA256>.deriveKey(
      inputKeyMaterial: ikmKey,
      salt: transcript,
      info: Data("stillalive-lan-v1-r2i".utf8),
      outputByteCount: 32
    )
    let sasKey = HKDF<SHA256>.deriveKey(
      inputKeyMaterial: ikmKey,
      salt: transcript,
      info: Data("stillalive-lan-v1-sas".utf8),
      outputByteCount: 4
    )
    let sasValue = sasKey.withUnsafeBytes { ptr -> UInt32 in
      let b0 = UInt32(ptr[0]) << 24
      let b1 = UInt32(ptr[1]) << 16
      let b2 = UInt32(ptr[2]) << 8
      let b3 = UInt32(ptr[3])
      return (b0 | b1 | b2 | b3) % 1_000_000
    }
    let pairingCode = String(format: "%06u", sasValue)

    return LanDerivedKeys(
      encryptKey: isInitiator ? keyI2R : keyR2I,
      decryptKey: isInitiator ? keyR2I : keyI2R,
      pairingCode: pairingCode,
      peerFingerprint: fingerprint(forPublicKeyBase64: peerHello.identityPubKey)
    )
  }

  private static func canonicalHello(_ hello: LanHelloMessage) -> Data {
    Data("\(hello.deviceId)|\(hello.identityPubKey)|\(hello.ephemeralPubKey)|\(hello.nonce)".utf8)
  }

  static func encodeFrame(type: UInt8, body: Data) throws -> Data {
    let length = 1 + body.count
    guard length <= lanMaxFrameBytes else {
      throw LanError.protocolError("帧体积超过上限")
    }
    var frame = Data(capacity: 4 + length)
    var beLen = UInt32(length).bigEndian
    withUnsafeBytes(of: &beLen) { frame.append(contentsOf: $0) }
    frame.append(type)
    frame.append(body)
    return frame
  }
}

final class LanCipher {
  private let encryptKey: SymmetricKey
  private let decryptKey: SymmetricKey
  private var sendCounter: UInt64 = 0
  private var receiveCounter: UInt64 = 0
  private let lock = NSLock()

  init(encryptKey: SymmetricKey, decryptKey: SymmetricKey) {
    self.encryptKey = encryptKey
    self.decryptKey = decryptKey
  }

  func encrypt(innerType: UInt8, payload: Data) throws -> Data {
    lock.lock()
    sendCounter += 1
    let counter = sendCounter
    lock.unlock()

    let iv = makeIv(counter: counter)
    let nonce = try AES.GCM.Nonce(data: iv)
    var plaintext = Data(capacity: 1 + payload.count)
    plaintext.append(innerType)
    plaintext.append(payload)

    let sealed = try AES.GCM.seal(plaintext, using: encryptKey, nonce: nonce, authenticating: iv)
    var out = Data(capacity: 12 + sealed.ciphertext.count + sealed.tag.count)
    out.append(iv)
    out.append(sealed.ciphertext)
    out.append(sealed.tag)
    return out
  }

  func decrypt(body: Data) throws -> (innerType: UInt8, payload: Data) {
    guard body.count >= 12 + 16 + 1 else {
      throw LanError.cryptoError("加密帧长度不足")
    }
    let iv = body.subdata(in: 0..<12)
    guard iv[0] == 0, iv[1] == 0, iv[2] == 0, iv[3] == 0 else {
      throw LanError.cryptoError("加密帧 IV 前缀无效")
    }
    var counter: UInt64 = 0
    for i in 4..<12 {
      counter = (counter << 8) | UInt64(iv[i])
    }

    lock.lock()
    if counter <= receiveCounter {
      lock.unlock()
      throw LanError.cryptoError("检测到重放或乱序加密帧")
    }
    lock.unlock()

    let ciphertext = body.subdata(in: 12..<(body.count - 16))
    let tag = body.subdata(in: (body.count - 16)..<body.count)
    let nonce = try AES.GCM.Nonce(data: iv)
    let box = try AES.GCM.SealedBox(nonce: nonce, ciphertext: ciphertext, tag: tag)
    let plaintext = try AES.GCM.open(box, using: decryptKey, authenticating: iv)
    guard plaintext.count >= 1 else {
      throw LanError.cryptoError("解密后的帧内容为空")
    }

    lock.lock()
    receiveCounter = counter
    lock.unlock()

    return (plaintext[0], plaintext.subdata(in: 1..<plaintext.count))
  }

  private func makeIv(counter: UInt64) -> Data {
    var iv = Data(count: 12)
    var beCounter = counter.bigEndian
    withUnsafeBytes(of: &beCounter) { ptr in
      for i in 0..<8 {
        iv[4 + i] = ptr[i]
      }
    }
    return iv
  }
}
