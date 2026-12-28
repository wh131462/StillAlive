package com.eternalheart.stillalive.lansync

import android.util.Base64
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.math.BigInteger
import java.nio.ByteBuffer
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.PublicKey
import java.security.SecureRandom
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPrivateKeySpec
import java.security.spec.ECPublicKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

const val LAN_FRAME_HELLO: Int = 0x01
const val LAN_FRAME_ENCRYPTED: Int = 0x10

const val LAN_INNER_PAIR_AUTH: Int = 0x11
const val LAN_INNER_PING: Int = 0x12
const val LAN_INNER_PONG: Int = 0x13
const val LAN_INNER_APP_JSON: Int = 0x20
const val LAN_INNER_FILE_META: Int = 0x30
const val LAN_INNER_FILE_CHUNK: Int = 0x31
const val LAN_INNER_FILE_END: Int = 0x32
const val LAN_INNER_FILE_CANCEL: Int = 0x33

const val LAN_MAX_FRAME_BYTES: Int = 16 * 1024 * 1024
const val LAN_FILE_CHUNK_BYTES: Int = 64 * 1024

data class LanHelloMessage(
  val v: Int,
  val deviceId: String,
  val deviceName: String,
  val platform: String,
  val appVersion: String,
  val identityPubKey: String,
  val ephemeralPubKey: String,
  val nonce: String,
) {
  fun toJson(): JSONObject = JSONObject()
    .put("v", v)
    .put("deviceId", deviceId)
    .put("deviceName", deviceName)
    .put("platform", platform)
    .put("appVersion", appVersion)
    .put("identityPubKey", identityPubKey)
    .put("ephemeralPubKey", ephemeralPubKey)
    .put("nonce", nonce)

  companion object {
    fun fromJson(obj: JSONObject): LanHelloMessage = LanHelloMessage(
      v = obj.optInt("v", 0),
      deviceId = obj.optString("deviceId", ""),
      deviceName = obj.optString("deviceName", "仍在设备"),
      platform = obj.optString("platform", "unknown"),
      appVersion = obj.optString("appVersion", ""),
      identityPubKey = obj.optString("identityPubKey", ""),
      ephemeralPubKey = obj.optString("ephemeralPubKey", ""),
      nonce = obj.optString("nonce", ""),
    )
  }
}

data class LanKeyPair(
  val privateKey: PrivateKey,
  val publicKey: PublicKey,
  val privateKeyBase64: String,
  val publicKeyBase64: String,
)

data class LanDerivedKeys(
  val encryptKey: ByteArray,
  val decryptKey: ByteArray,
  val pairingCode: String,
  val peerFingerprint: String,
)

object LanCrypto {
  private val random = SecureRandom()

  private fun p256Params(): ECParameterSpec {
    val params = AlgorithmParameters.getInstance("EC")
    params.init(ECGenParameterSpec("secp256r1"))
    return params.getParameterSpec(ECParameterSpec::class.java)
  }

  private fun toFixed32(value: BigInteger): ByteArray {
    val raw = value.toByteArray()
    if (raw.size == 32) return raw
    if (raw.size > 32) {
      val trimmed = ByteArray(32)
      System.arraycopy(raw, raw.size - 32, trimmed, 0, 32)
      return trimmed
    }
    val padded = ByteArray(32)
    System.arraycopy(raw, 0, padded, 32 - raw.size, raw.size)
    return padded
  }

  private fun leftPad32(bytes: ByteArray): ByteArray {
    if (bytes.size == 32) return bytes
    require(bytes.size < 32) { "ECDH 共享密钥长度异常：${bytes.size}" }
    val out = ByteArray(32)
    System.arraycopy(bytes, 0, out, 32 - bytes.size, bytes.size)
    return out
  }

  private fun encodeUncompressedPublicKey(pub: ECPublicKey): ByteArray {
    val out = ByteArray(65)
    out[0] = 0x04
    val x = toFixed32(pub.w.affineX)
    val y = toFixed32(pub.w.affineY)
    System.arraycopy(x, 0, out, 1, 32)
    System.arraycopy(y, 0, out, 33, 32)
    return out
  }

  private fun decodeUncompressedPublicKey(raw: ByteArray): ECPublicKey {
    require(raw.size == 65 && raw[0] == 0x04.toByte()) { "对端 P-256 公钥格式无效" }
    val x = BigInteger(1, raw.copyOfRange(1, 33))
    val y = BigInteger(1, raw.copyOfRange(33, 65))
    val spec = ECPublicKeySpec(ECPoint(x, y), p256Params())
    return KeyFactory.getInstance("EC").generatePublic(spec) as ECPublicKey
  }

  fun generateKeyPair(): LanKeyPair {
    val kpg = KeyPairGenerator.getInstance("EC")
    kpg.initialize(ECGenParameterSpec("secp256r1"), random)
    val kp = kpg.generateKeyPair()
    val priv = kp.private as ECPrivateKey
    val pub = kp.public as ECPublicKey
    val privBytes = toFixed32(priv.s)
    val pubBytes = encodeUncompressedPublicKey(pub)
    return LanKeyPair(
      privateKey = priv,
      publicKey = pub,
      privateKeyBase64 = Base64.encodeToString(privBytes, Base64.NO_WRAP),
      publicKeyBase64 = Base64.encodeToString(pubBytes, Base64.NO_WRAP),
    )
  }

  fun loadKeyPair(privateKeyBase64: String, publicKeyBase64: String): LanKeyPair {
    val privBytes = Base64.decode(privateKeyBase64, Base64.DEFAULT)
    val pubBytes = Base64.decode(publicKeyBase64, Base64.DEFAULT)
    require(privBytes.size == 32) { "身份私钥必须是 32 字节 P-256 标量" }
    val pub = decodeUncompressedPublicKey(pubBytes)
    val privSpec = ECPrivateKeySpec(BigInteger(1, privBytes), p256Params())
    val priv = KeyFactory.getInstance("EC").generatePrivate(privSpec) as ECPrivateKey
    return LanKeyPair(
      privateKey = priv,
      publicKey = pub,
      privateKeyBase64 = privateKeyBase64,
      publicKeyBase64 = publicKeyBase64,
    )
  }

  fun randomNonceBase64(): String {
    val bytes = ByteArray(32)
    random.nextBytes(bytes)
    return Base64.encodeToString(bytes, Base64.NO_WRAP)
  }

  fun sha256Hex(bytes: ByteArray): String {
    val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
    return digest.joinToString("") { "%02x".format(it) }
  }

  fun fingerprint(publicKeyBase64: String): String {
    val raw = Base64.decode(publicKeyBase64, Base64.DEFAULT)
    return sha256Hex(raw)
  }

  fun sha256OfStream(stream: InputStream): Pair<Long, String> {
    val digest = MessageDigest.getInstance("SHA-256")
    val buffer = ByteArray(256 * 1024)
    var total = 0L
    while (true) {
      val read = stream.read(buffer)
      if (read <= 0) break
      digest.update(buffer, 0, read)
      total += read
    }
    val hex = digest.digest().joinToString("") { "%02x".format(it) }
    return total to hex
  }

  private fun ecdhSecret(privateKey: PrivateKey, peerPublicKeyBase64: String): ByteArray {
    val peerPub = decodeUncompressedPublicKey(Base64.decode(peerPublicKeyBase64, Base64.DEFAULT))
    val ka = KeyAgreement.getInstance("ECDH")
    ka.init(privateKey)
    ka.doPhase(peerPub, true)
    return leftPad32(ka.generateSecret())
  }

  private fun hmacSha256(key: ByteArray, data: ByteArray): ByteArray {
    val mac = Mac.getInstance("HmacSHA256")
    mac.init(SecretKeySpec(key, "HmacSHA256"))
    return mac.doFinal(data)
  }

  fun hkdfSha256(ikm: ByteArray, salt: ByteArray, info: String, length: Int): ByteArray {
    val prk = hmacSha256(if (salt.isEmpty()) ByteArray(32) else salt, ikm)
    val infoBytes = info.toByteArray(Charsets.UTF_8)
    val okm = ByteArray(length)
    var t = ByteArray(0)
    var offset = 0
    var counter = 1
    while (offset < length) {
      val input = ByteArray(t.size + infoBytes.size + 1)
      System.arraycopy(t, 0, input, 0, t.size)
      System.arraycopy(infoBytes, 0, input, t.size, infoBytes.size)
      input[input.size - 1] = counter.toByte()
      t = hmacSha256(prk, input)
      val toCopy = minOf(t.size, length - offset)
      System.arraycopy(t, 0, okm, offset, toCopy)
      offset += toCopy
      counter += 1
    }
    return okm
  }

  private fun canonicalHello(hello: LanHelloMessage): ByteArray =
    "${hello.deviceId}|${hello.identityPubKey}|${hello.ephemeralPubKey}|${hello.nonce}".toByteArray(Charsets.UTF_8)

  fun deriveSessionKeys(
    isInitiator: Boolean,
    localIdentity: LanKeyPair,
    localEphemeral: LanKeyPair,
    initiatorHello: LanHelloMessage,
    responderHello: LanHelloMessage,
  ): LanDerivedKeys {
    val peerHello = if (isInitiator) responderHello else initiatorHello
    val ssEph = ecdhSecret(localEphemeral.privateKey, peerHello.ephemeralPubKey)
    val ssId = ecdhSecret(localIdentity.privateKey, peerHello.identityPubKey)
    val ikm = ByteArray(64)
    System.arraycopy(ssEph, 0, ikm, 0, 32)
    System.arraycopy(ssId, 0, ikm, 32, 32)

    val digest = MessageDigest.getInstance("SHA-256")
    digest.update(canonicalHello(initiatorHello))
    digest.update(canonicalHello(responderHello))
    val transcript = digest.digest()

    val keyI2R = hkdfSha256(ikm, transcript, "stillalive-lan-v1-i2r", 32)
    val keyR2I = hkdfSha256(ikm, transcript, "stillalive-lan-v1-r2i", 32)
    val sasBytes = hkdfSha256(ikm, transcript, "stillalive-lan-v1-sas", 4)
    val sasUnsigned = ByteBuffer.wrap(sasBytes).int.toLong() and 0xffffffffL
    val pairingCode = "%06d".format(sasUnsigned % 1_000_000L)

    return LanDerivedKeys(
      encryptKey = if (isInitiator) keyI2R else keyR2I,
      decryptKey = if (isInitiator) keyR2I else keyI2R,
      pairingCode = pairingCode,
      peerFingerprint = fingerprint(peerHello.identityPubKey),
    )
  }

  fun encodeFrame(frameType: Int, body: ByteArray): ByteArray {
    val length = 1 + body.size
    require(length <= LAN_MAX_FRAME_BYTES) { "帧体积超过上限：$length" }
    val out = ByteArray(4 + length)
    val buf = ByteBuffer.wrap(out)
    buf.putInt(length)
    buf.put(frameType.toByte())
    buf.put(body)
    return out
  }

  fun uniqueFile(dir: File, desiredName: String): File {
    val cleaned = File(desiredName).name.replace(Regex("[\\\\/:*?\"<>|\\u0000-\\u001f]"), "_").trim()
    val safe = (if (cleaned.isEmpty()) "file.bin" else cleaned).take(180)
    val dot = safe.lastIndexOf('.')
    val stem = if (dot > 0) safe.substring(0, dot) else safe
    val ext = if (dot > 0) safe.substring(dot) else ""
    var candidate = File(dir, safe)
    var index = 1
    while (candidate.exists()) {
      candidate = File(dir, "$stem-$index$ext")
      index += 1
    }
    return candidate
  }
}

class LanCipher(
  private val encryptKey: ByteArray,
  private val decryptKey: ByteArray,
) {
  private var sendCounter = 0L
  private var receiveCounter = 0L
  private val sendLock = Any()
  private val receiveLock = Any()

  private fun makeIv(counter: Long): ByteArray {
    val iv = ByteArray(12)
    ByteBuffer.wrap(iv).putInt(0).putLong(counter)
    return iv
  }

  fun encrypt(innerType: Int, payload: ByteArray): ByteArray {
    val iv: ByteArray
    synchronized(sendLock) {
      sendCounter += 1L
      iv = makeIv(sendCounter)
    }
    val plaintext = ByteArray(1 + payload.size)
    plaintext[0] = innerType.toByte()
    System.arraycopy(payload, 0, plaintext, 1, payload.size)

    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(encryptKey, "AES"), GCMParameterSpec(128, iv))
    cipher.updateAAD(iv)
    val sealed = cipher.doFinal(plaintext)

    val out = ByteArray(12 + sealed.size)
    System.arraycopy(iv, 0, out, 0, 12)
    System.arraycopy(sealed, 0, out, 12, sealed.size)
    return out
  }

  fun decrypt(body: ByteArray): Pair<Int, ByteArray> {
    require(body.size >= 12 + 16 + 1) { "加密帧长度不足" }
    val iv = body.copyOfRange(0, 12)
    val buf = ByteBuffer.wrap(iv)
    require(buf.int == 0) { "加密帧 IV 前缀无效" }
    val counter = buf.long
    synchronized(receiveLock) {
      require(counter > receiveCounter) { "检测到重放或乱序加密帧" }
    }
    val sealed = body.copyOfRange(12, body.size)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(decryptKey, "AES"), GCMParameterSpec(128, iv))
    cipher.updateAAD(iv)
    val plaintext = cipher.doFinal(sealed)
    require(plaintext.isNotEmpty()) { "解密后的帧内容为空" }
    synchronized(receiveLock) {
      receiveCounter = counter
    }
    val innerType = plaintext[0].toInt() and 0xff
    return innerType to plaintext.copyOfRange(1, plaintext.size)
  }
}
