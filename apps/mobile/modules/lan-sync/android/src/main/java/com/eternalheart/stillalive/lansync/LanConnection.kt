package com.eternalheart.stillalive.lansync

import android.content.Context
import android.net.Uri
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.DataInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.net.Socket
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

private const val SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000L
private const val SESSION_IDLE_REASON = "长时间无操作，已自动断开连接"

class LanConnection(
  val sessionId: String,
  private val context: Context,
  private val socket: Socket,
  private val isInitiator: Boolean,
  private val peerHost: String,
  private val peerPort: Int,
  private val localIdentity: LanKeyPair,
  deviceId: String,
  deviceName: String,
  platform: String,
  appVersion: String,
  private val trustedProvider: () -> Map<String, String>,
  private val onTrustLearned: (String, String) -> Unit,
  private val onSessionState: (Map<String, Any?>) -> Unit,
  private val onEvent: (Map<String, Any?>) -> Unit,
  private val onClosed: (String, String?, String) -> Unit,
) {
  private val localEphemeral = LanCrypto.generateKeyPair()
  private val localHello = LanHelloMessage(
    v = 1,
    deviceId = deviceId,
    deviceName = deviceName,
    platform = platform,
    appVersion = appVersion,
    identityPubKey = localIdentity.publicKeyBase64,
    ephemeralPubKey = localEphemeral.publicKeyBase64,
    nonce = LanCrypto.randomNonceBase64(),
  )

  private val writeLock = Any()
  private val outputStream = BufferedOutputStream(socket.getOutputStream(), 128 * 1024)
  private val inputStream = DataInputStream(BufferedInputStream(socket.getInputStream(), 128 * 1024))

  @Volatile private var peerHello: LanHelloMessage? = null
  @Volatile private var cipher: LanCipher? = null
  @Volatile private var state = "connecting"
  @Volatile private var pairingCode: String? = null
  @Volatile private var peerFingerprint = ""
  @Volatile private var localAccepted = false
  @Volatile private var peerAccepted = false
  @Volatile private var localTrusted = false
  @Volatile private var peerTrusted = false
  @Volatile private var lastActivityAt = System.currentTimeMillis()
  @Volatile private var lastUserActivityAt = System.currentTimeMillis()
  private val closed = AtomicBoolean(false)

  private data class IncomingFile(
    val transferId: String,
    val fileName: String,
    val mimeType: String,
    val sizeBytes: Long,
    val expectedSha256: String,
    val purpose: String,
    val metaJson: String?,
    val partFile: File,
    val finalFile: File,
    val output: FileOutputStream,
    val digest: MessageDigest,
    var bytesDone: Long = 0L,
    var lastProgressAt: Long = 0L,
  )

  private val incomingFiles = ConcurrentHashMap<String, IncomingFile>()
  private val cancelledOutgoing = ConcurrentHashMap.newKeySet<String>()

  fun start() {
    socket.tcpNoDelay = true
    Thread({ readLoop() }, "stillalive-lan-rx-$sessionId").apply { isDaemon = true }.start()
    if (isInitiator) {
      try {
        writeFrame(LAN_FRAME_HELLO, localHello.toJson().toString().toByteArray(Charsets.UTF_8))
      } catch (e: Exception) {
        close(e.message ?: "发送握手失败")
      }
    }
  }

  fun checkHeartbeat(now: Long) {
    if (closed.get()) return
    if (now - lastActivityAt > 45_000L) {
      close("心跳超时")
      return
    }
    if (state == "connected" && now - lastUserActivityAt > SESSION_IDLE_TIMEOUT_MS) {
      close(SESSION_IDLE_REASON)
      return
    }
    if (state == "connected" && cipher != null) {
      try {
        sendEncrypted(LAN_INNER_PING, ByteArray(0))
      } catch (_: Exception) {
        // ignore
      }
    }
  }

  fun respondPairing(accept: Boolean, trust: Boolean) {
    val peer = peerHello ?: return
    if (closed.get() || cipher == null) return
    try {
      if (accept) {
        localAccepted = true
        localTrusted = trust
        if (trust) onTrustLearned(peer.deviceId, peerFingerprint)
        sendEncryptedJson(LAN_INNER_PAIR_AUTH, JSONObject().put("accepted", true).put("trusted", trust))
        evaluatePairingCompletion()
      } else {
        sendEncryptedJson(
          LAN_INNER_PAIR_AUTH,
          JSONObject().put("accepted", false).put("trusted", false).put("reason", "对方拒绝了配对请求"),
        )
        close("已拒绝配对请求")
      }
    } catch (e: Exception) {
      close(e.message ?: "配对确认发送失败")
    }
  }

  fun sendJson(payload: String) {
    require(!closed.get() && state == "connected" && cipher != null) { "当前设备尚未连接" }
    lastUserActivityAt = System.currentTimeMillis()
    sendEncrypted(LAN_INNER_APP_JSON, payload.toByteArray(Charsets.UTF_8))
  }

  fun sendFile(
    transferId: String,
    fileUri: String,
    fileName: String,
    mimeType: String,
    purpose: String,
    metaJson: String?,
  ) {
    val peer = peerHello
    require(!closed.get() && state == "connected" && cipher != null && peer != null) { "当前设备尚未连接" }
    lastUserActivityAt = System.currentTimeMillis()
    val (sizeBytes, sha256) = openUriStream(fileUri).use { LanCrypto.sha256OfStream(it) }

    val meta = JSONObject()
      .put("transferId", transferId)
      .put("fileName", fileName)
      .put("mimeType", mimeType)
      .put("sizeBytes", sizeBytes)
      .put("sha256", sha256)
      .put("purpose", purpose)
    if (metaJson != null) meta.put("metaJson", metaJson)

    onEvent(
      mutableMapOf<String, Any?>(
        "type" to "file_started",
        "sessionId" to sessionId,
        "peerDeviceId" to peer.deviceId,
        "transferId" to transferId,
        "direction" to "outgoing",
        "fileName" to fileName,
        "mimeType" to mimeType,
        "sizeBytes" to sizeBytes,
        "sha256" to sha256,
        "purpose" to purpose,
        "metaJson" to metaJson,
      ),
    )

    try {
      sendEncryptedJson(LAN_INNER_FILE_META, meta)
      val idBytes = transferId.toByteArray(Charsets.UTF_8)
      require(idBytes.size <= 255) { "transferId 过长" }
      val buffer = ByteArray(LAN_FILE_CHUNK_BYTES)
      var bytesDone = 0L
      var lastProgressAt = 0L

      openUriStream(fileUri).use { stream ->
        while (true) {
          if (closed.get() || cancelledOutgoing.contains(transferId)) {
            throw IllegalStateException(if (closed.get()) "连接已断开" else "传输已取消")
          }
          val read = stream.read(buffer)
          if (read <= 0) break
          val payload = ByteArray(1 + idBytes.size + read)
          payload[0] = idBytes.size.toByte()
          System.arraycopy(idBytes, 0, payload, 1, idBytes.size)
          System.arraycopy(buffer, 0, payload, 1 + idBytes.size, read)
          sendEncrypted(LAN_INNER_FILE_CHUNK, payload)
          lastUserActivityAt = System.currentTimeMillis()
          bytesDone += read
          val now = System.currentTimeMillis()
          if (now - lastProgressAt >= 120L || bytesDone == sizeBytes) {
            lastProgressAt = now
            onEvent(
              mapOf(
                "type" to "file_progress",
                "sessionId" to sessionId,
                "peerDeviceId" to peer.deviceId,
                "transferId" to transferId,
                "direction" to "outgoing",
                "bytesDone" to bytesDone,
                "bytesTotal" to sizeBytes,
              ),
            )
          }
        }
      }

      sendEncryptedJson(LAN_INNER_FILE_END, JSONObject().put("transferId", transferId).put("sha256", sha256))
      cancelledOutgoing.remove(transferId)
      onEvent(
        mapOf(
          "type" to "file_sent",
          "sessionId" to sessionId,
          "peerDeviceId" to peer.deviceId,
          "transferId" to transferId,
          "sizeBytes" to sizeBytes,
          "sha256" to sha256,
        ),
      )
    } catch (e: Exception) {
      cancelledOutgoing.remove(transferId)
      val reason = e.message ?: "文件发送失败"
      if (!closed.get()) {
        try {
          sendEncryptedJson(LAN_INNER_FILE_CANCEL, JSONObject().put("transferId", transferId).put("reason", reason))
        } catch (_: Exception) {
          // ignore
        }
      }
      onEvent(
        mapOf(
          "type" to "file_failed",
          "sessionId" to sessionId,
          "peerDeviceId" to peer.deviceId,
          "transferId" to transferId,
          "direction" to "outgoing",
          "reason" to reason,
        ),
      )
      throw e
    }
  }

  fun cancelTransfer(transferId: String) {
    cancelledOutgoing.add(transferId)
    incomingFiles[transferId]?.let { abortIncoming(it, "已取消接收") }
    if (!closed.get() && cipher != null) {
      try {
        sendEncryptedJson(LAN_INNER_FILE_CANCEL, JSONObject().put("transferId", transferId).put("reason", "对方已取消传输"))
      } catch (_: Exception) {
        // ignore
      }
    }
  }

  fun close(reason: String) {
    if (!closed.compareAndSet(false, true)) return
    state = "disconnected"
    incomingFiles.values.toList().forEach { abortIncoming(it, reason) }
    try {
      socket.close()
    } catch (_: Exception) {
      // ignore
    }
    onClosed(sessionId, peerHello?.deviceId, reason)
  }

  private fun readLoop() {
    try {
      while (!closed.get()) {
        val length = inputStream.readInt()
        if (length < 1 || length > LAN_MAX_FRAME_BYTES) {
          close("收到非法帧长度：$length")
          return
        }
        val frameType = inputStream.readUnsignedByte()
        val body = ByteArray(length - 1)
        inputStream.readFully(body)
        lastActivityAt = System.currentTimeMillis()

        if (cipher == null) {
          if (frameType != LAN_FRAME_HELLO) {
            close("握手前收到非法帧")
            return
          }
          handleHello(body)
        } else {
          if (frameType != LAN_FRAME_ENCRYPTED) {
            close("握手后收到明文帧")
            return
          }
          handleEncrypted(body)
        }
      }
    } catch (e: Exception) {
      close(e.message ?: "连接已关闭")
    }
  }

  private fun handleHello(body: ByteArray) {
    val peer = LanHelloMessage.fromJson(JSONObject(String(body, Charsets.UTF_8)))
    if (peer.v != 1 || peer.deviceId.isEmpty() || peer.identityPubKey.isEmpty() || peer.ephemeralPubKey.isEmpty()) {
      close("握手字段缺失或版本不兼容")
      return
    }
    if (peer.deviceId == localHello.deviceId) {
      close("无法连接当前设备自身")
      return
    }
    peerHello = peer
    if (!isInitiator) {
      writeFrame(LAN_FRAME_HELLO, localHello.toJson().toString().toByteArray(Charsets.UTF_8))
    }
    val derived = LanCrypto.deriveSessionKeys(
      isInitiator = isInitiator,
      localIdentity = localIdentity,
      localEphemeral = localEphemeral,
      initiatorHello = if (isInitiator) localHello else peer,
      responderHello = if (isInitiator) peer else localHello,
    )
    cipher = LanCipher(derived.encryptKey, derived.decryptKey)
    pairingCode = derived.pairingCode
    peerFingerprint = derived.peerFingerprint

    if (trustedProvider()[peer.deviceId] == peerFingerprint) {
      localAccepted = true
      localTrusted = true
      sendEncryptedJson(LAN_INNER_PAIR_AUTH, JSONObject().put("accepted", true).put("trusted", true))
      emitSessionState()
    } else {
      state = if (isInitiator) "pairing_outgoing" else "pairing_incoming"
      emitSessionState()
    }
  }

  private fun handleEncrypted(body: ByteArray) {
    val activeCipher = cipher ?: return
    val (innerType, payload) = activeCipher.decrypt(body)
    if (innerType != LAN_INNER_PING && innerType != LAN_INNER_PONG && innerType != LAN_INNER_PAIR_AUTH) {
      lastUserActivityAt = System.currentTimeMillis()
    }
    when (innerType) {
      LAN_INNER_PAIR_AUTH -> handlePairAuth(payload)
      LAN_INNER_PING -> sendEncrypted(LAN_INNER_PONG, ByteArray(0))
      LAN_INNER_PONG -> Unit
      LAN_INNER_APP_JSON -> {
        val peer = peerHello ?: return
        if (state != "connected") {
          close("未完成配对前收到业务消息")
          return
        }
        onEvent(
          mapOf(
            "type" to "json_received",
            "sessionId" to sessionId,
            "peerDeviceId" to peer.deviceId,
            "payload" to String(payload, Charsets.UTF_8),
          ),
        )
      }
      LAN_INNER_FILE_META -> if (state == "connected") handleFileMeta(payload)
      LAN_INNER_FILE_CHUNK -> if (state == "connected") handleFileChunk(payload)
      LAN_INNER_FILE_END -> if (state == "connected") handleFileEnd(payload)
      LAN_INNER_FILE_CANCEL -> handleFileCancel(payload)
    }
  }

  private fun handlePairAuth(payload: ByteArray) {
    val json = JSONObject(String(payload, Charsets.UTF_8))
    if (!json.optBoolean("accepted", false)) {
      close(json.optString("reason", "对方拒绝了配对请求"))
      return
    }
    peerAccepted = true
    peerTrusted = json.optBoolean("trusted", false)
    val peer = peerHello
    if (isInitiator && !localAccepted) {
      localAccepted = true
      localTrusted = peerTrusted
      if (peerTrusted && peer != null) {
        onTrustLearned(peer.deviceId, peerFingerprint)
      }
      sendEncryptedJson(LAN_INNER_PAIR_AUTH, JSONObject().put("accepted", true).put("trusted", localTrusted))
    }
    evaluatePairingCompletion()
  }

  private fun evaluatePairingCompletion() {
    if (localAccepted && peerAccepted) {
      state = "connected"
      lastUserActivityAt = System.currentTimeMillis()
      emitSessionState()
    }
  }

  private fun handleFileMeta(payload: ByteArray) {
    val peer = peerHello ?: return
    val json = JSONObject(String(payload, Charsets.UTF_8))
    val transferId = json.optString("transferId", "")
    val fileName = json.optString("fileName", "")
    val sizeBytes = json.optLong("sizeBytes", -1L)
    val sha256 = json.optString("sha256", "")
    if (transferId.isEmpty() || fileName.isEmpty() || sizeBytes < 0 || sha256.isEmpty()) return

    val mimeType = json.optString("mimeType", "application/octet-stream")
    val purpose = if (json.optString("purpose", "file") == "sync_media") "sync_media" else "file"
    val metaJson = if (json.has("metaJson") && !json.isNull("metaJson")) json.optString("metaJson") else null

    val baseDir = if (purpose == "sync_media") {
      File(context.cacheDir, "lan-sync-temp")
    } else {
      File(context.filesDir, "lan-received")
    }
    baseDir.mkdirs()
    val finalFile = LanCrypto.uniqueFile(baseDir, fileName)
    val partFile = File(baseDir, "${finalFile.name}.$transferId.part")

    try {
      val fos = FileOutputStream(partFile)
      incomingFiles[transferId] = IncomingFile(
        transferId = transferId,
        fileName = fileName,
        mimeType = mimeType,
        sizeBytes = sizeBytes,
        expectedSha256 = sha256,
        purpose = purpose,
        metaJson = metaJson,
        partFile = partFile,
        finalFile = finalFile,
        output = fos,
        digest = MessageDigest.getInstance("SHA-256"),
      )
      onEvent(
        mapOf(
          "type" to "file_started",
          "sessionId" to sessionId,
          "peerDeviceId" to peer.deviceId,
          "transferId" to transferId,
          "direction" to "incoming",
          "fileName" to fileName,
          "mimeType" to mimeType,
          "sizeBytes" to sizeBytes,
          "sha256" to sha256,
          "purpose" to purpose,
          "metaJson" to metaJson,
        ),
      )
    } catch (e: Exception) {
      onEvent(
        mapOf(
          "type" to "file_failed",
          "sessionId" to sessionId,
          "peerDeviceId" to peer.deviceId,
          "transferId" to transferId,
          "direction" to "incoming",
          "reason" to (e.message ?: "无法创建接收文件"),
        ),
      )
    }
  }

  private fun handleFileChunk(payload: ByteArray) {
    val peer = peerHello ?: return
    if (payload.size < 2) return
    val idLen = payload[0].toInt() and 0xff
    if (1 + idLen > payload.size) return
    val transferId = String(payload, 1, idLen, Charsets.UTF_8)
    val incoming = incomingFiles[transferId] ?: return
    val chunkOffset = 1 + idLen
    val chunkLen = payload.size - chunkOffset
    try {
      incoming.output.write(payload, chunkOffset, chunkLen)
      incoming.digest.update(payload, chunkOffset, chunkLen)
      incoming.bytesDone += chunkLen
      val now = System.currentTimeMillis()
      if (now - incoming.lastProgressAt >= 120L || incoming.bytesDone >= incoming.sizeBytes) {
        incoming.lastProgressAt = now
        onEvent(
          mapOf(
            "type" to "file_progress",
            "sessionId" to sessionId,
            "peerDeviceId" to peer.deviceId,
            "transferId" to transferId,
            "direction" to "incoming",
            "bytesDone" to incoming.bytesDone,
            "bytesTotal" to incoming.sizeBytes,
          ),
        )
      }
    } catch (e: Exception) {
      abortIncoming(incoming, e.message ?: "写入接收文件失败")
    }
  }

  private fun handleFileEnd(payload: ByteArray) {
    val peer = peerHello ?: return
    val json = JSONObject(String(payload, Charsets.UTF_8))
    val transferId = json.optString("transferId", "")
    val incoming = incomingFiles.remove(transferId) ?: return
    try {
      incoming.output.flush()
      incoming.output.close()
    } catch (_: Exception) {
      // ignore
    }
    val actualSha = incoming.digest.digest().joinToString("") { "%02x".format(it) }
    val endSha = if (json.has("sha256")) json.optString("sha256", actualSha) else actualSha
    if (incoming.bytesDone != incoming.sizeBytes || actualSha != incoming.expectedSha256 || endSha != actualSha) {
      incoming.partFile.delete()
      onEvent(
        mapOf(
          "type" to "file_failed",
          "sessionId" to sessionId,
          "peerDeviceId" to peer.deviceId,
          "transferId" to transferId,
          "direction" to "incoming",
          "reason" to "文件完整性校验失败",
        ),
      )
      return
    }
    if (!incoming.partFile.renameTo(incoming.finalFile)) {
      incoming.partFile.copyTo(incoming.finalFile, overwrite = true)
      incoming.partFile.delete()
    }
    onEvent(
      mapOf(
        "type" to "file_received",
        "sessionId" to sessionId,
        "peerDeviceId" to peer.deviceId,
        "transferId" to transferId,
        "fileName" to incoming.fileName,
        "mimeType" to incoming.mimeType,
        "sizeBytes" to incoming.sizeBytes,
        "sha256" to actualSha,
        "localUri" to Uri.fromFile(incoming.finalFile).toString(),
        "purpose" to incoming.purpose,
        "metaJson" to incoming.metaJson,
      ),
    )
  }

  private fun handleFileCancel(payload: ByteArray) {
    val json = JSONObject(String(payload, Charsets.UTF_8))
    val transferId = json.optString("transferId", "")
    if (transferId.isEmpty()) return
    cancelledOutgoing.add(transferId)
    incomingFiles[transferId]?.let { abortIncoming(it, json.optString("reason", "对方取消了传输")) }
  }

  private fun abortIncoming(incoming: IncomingFile, reason: String) {
    incomingFiles.remove(incoming.transferId)
    try {
      incoming.output.close()
    } catch (_: Exception) {
      // ignore
    }
    incoming.partFile.delete()
    peerHello?.let { peer ->
      onEvent(
        mapOf(
          "type" to "file_failed",
          "sessionId" to sessionId,
          "peerDeviceId" to peer.deviceId,
          "transferId" to incoming.transferId,
          "direction" to "incoming",
          "reason" to reason,
        ),
      )
    }
  }

  private fun writeFrame(frameType: Int, body: ByteArray) {
    val frame = LanCrypto.encodeFrame(frameType, body)
    synchronized(writeLock) {
      outputStream.write(frame)
      outputStream.flush()
    }
  }

  private fun sendEncryptedJson(innerType: Int, json: JSONObject) {
    sendEncrypted(innerType, json.toString().toByteArray(Charsets.UTF_8))
  }

  private fun sendEncrypted(innerType: Int, payload: ByteArray) {
    val activeCipher = cipher ?: throw IllegalStateException("加密通道未就绪")
    synchronized(writeLock) {
      val encrypted = activeCipher.encrypt(innerType, payload)
      val frame = LanCrypto.encodeFrame(LAN_FRAME_ENCRYPTED, encrypted)
      outputStream.write(frame)
      outputStream.flush()
    }
  }

  fun sessionInfo(): Map<String, Any?>? {
    val peer = peerHello ?: return null
    val trusted = trustedProvider()[peer.deviceId] == peerFingerprint
    return mapOf(
      "sessionId" to sessionId,
      "peerDeviceId" to peer.deviceId,
      "peerDeviceName" to peer.deviceName,
      "peerPlatform" to normalizePlatform(peer.platform),
      "peerAppVersion" to peer.appVersion,
      "peerHost" to peerHost,
      "peerPort" to peerPort,
      "peerFingerprint" to peerFingerprint,
      "state" to state,
      "pairingCode" to pairingCode,
      "trusted" to trusted,
      "isInitiator" to isInitiator,
    )
  }

  private fun emitSessionState() {
    sessionInfo()?.let(onSessionState)
  }

  private fun normalizePlatform(raw: String): String =
    when (raw) {
      "ios", "android", "macos", "windows", "linux" -> raw
      else -> "unknown"
    }

  private fun openUriStream(fileUri: String): InputStream {
    val parsed = Uri.parse(fileUri)
    return if (parsed.scheme == "content") {
      context.contentResolver.openInputStream(parsed) ?: throw IllegalStateException("无法读取文件：$fileUri")
    } else {
      val path = if (parsed.scheme == "file") parsed.path ?: fileUri else fileUri
      FileInputStream(File(path))
    }
  }
}
