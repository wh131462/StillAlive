import CryptoKit
import Foundation
import Network

private let sessionIdleTimeout: TimeInterval = 30 * 60
private let sessionIdleReason = "长时间无操作，已自动断开连接"

final class LanConnection {
  let sessionId: String
  let isInitiator: Bool
  let peerHost: String
  let peerPort: Int

  private let connection: NWConnection
  private let queue: DispatchQueue
  private let localIdentity: LanKeyPair
  private let localEphemeral: LanKeyPair
  private let localHello: LanHelloMessage
  private let trustedProvider: () -> [String: String]
  private let onTrustLearned: (String, String) -> Void
  private let onSessionState: ([String: Any]) -> Void
  private let onEvent: ([String: Any]) -> Void
  private let onClosed: (String, String?, String) -> Void

  private var peerHello: LanHelloMessage?
  private var cipher: LanCipher?
  private var state: String = "connecting"
  private var pairingCode: String?
  private var peerFingerprint: String = ""
  private var localAccepted = false
  private var peerAccepted = false
  private var localTrusted = false
  private var peerTrusted = false
  private var closed = false
  private var lastActivity = Date()
  private var lastUserActivityAt = Date()
  private let userActivityLock = NSLock()
  private var receiveBuffer = Data()

  private var incomingFiles: [String: IncomingFile] = [:]
  private var cancelledOutgoing: Set<String> = []
  private let transferLock = NSLock()
  private let sendOrderLock = NSLock()

  private struct IncomingFile {
    let transferId: String
    let fileName: String
    let mimeType: String
    let sizeBytes: Int64
    let expectedSha256: String
    let purpose: String
    let metaJson: String?
    let partUrl: URL
    let finalUrl: URL
    let handle: FileHandle
    var hasher: SHA256
    var bytesDone: Int64
    var lastProgressAt: TimeInterval
  }

  init(
    sessionId: String,
    connection: NWConnection,
    isInitiator: Bool,
    peerHost: String,
    peerPort: Int,
    localIdentity: LanKeyPair,
    deviceId: String,
    deviceName: String,
    platform: String,
    appVersion: String,
    queue: DispatchQueue,
    trustedProvider: @escaping () -> [String: String],
    onTrustLearned: @escaping (String, String) -> Void,
    onSessionState: @escaping ([String: Any]) -> Void,
    onEvent: @escaping ([String: Any]) -> Void,
    onClosed: @escaping (String, String?, String) -> Void
  ) {
    self.sessionId = sessionId
    self.connection = connection
    self.isInitiator = isInitiator
    self.peerHost = peerHost
    self.peerPort = peerPort
    self.localIdentity = localIdentity
    self.localEphemeral = LanKeyPair.generate()
    self.localHello = LanHelloMessage(
      v: 1,
      deviceId: deviceId,
      deviceName: deviceName,
      platform: platform,
      appVersion: appVersion,
      identityPubKey: localIdentity.publicKeyBase64,
      ephemeralPubKey: localEphemeral.publicKeyBase64,
      nonce: LanCrypto.randomNonceBase64()
    )
    self.queue = queue
    self.trustedProvider = trustedProvider
    self.onTrustLearned = onTrustLearned
    self.onSessionState = onSessionState
    self.onEvent = onEvent
    self.onClosed = onClosed
  }

  func start() {
    connection.stateUpdateHandler = { [weak self] newState in
      guard let self else { return }
      switch newState {
      case .ready:
        if self.isInitiator {
          self.sendHello()
        }
        self.receiveLoop()
      case .failed(let error):
        self.close(reason: error.localizedDescription)
      case .cancelled:
        self.close(reason: "连接已关闭")
      default:
        break
      }
    }
    connection.start(queue: queue)
  }

  func checkHeartbeat(now: Date) {
    queue.async { [weak self] in
      guard let self, !self.closed else { return }
      if now.timeIntervalSince(self.lastActivity) > 45 {
        self.close(reason: "心跳超时")
        return
      }
      if self.state == "connected", self.idleTime(now: now) > sessionIdleTimeout {
        self.close(reason: sessionIdleReason)
        return
      }
      if self.state == "connected", self.cipher != nil {
        try? self.sendEncrypted(innerType: LanFrameType.ping, payload: Data())
      }
    }
  }

  func respondPairing(accept: Bool, trust: Bool) {
    queue.async { [weak self] in
      guard let self, !self.closed, self.cipher != nil, let peerHello = self.peerHello else { return }
      if accept {
        self.localAccepted = true
        self.localTrusted = trust
        if trust {
          self.onTrustLearned(peerHello.deviceId, self.peerFingerprint)
        }
        try? self.sendEncryptedJson(innerType: LanFrameType.pairAuth, dict: ["accepted": true, "trusted": trust])
        self.evaluatePairingCompletion()
      } else {
        try? self.sendEncryptedJson(innerType: LanFrameType.pairAuth, dict: ["accepted": false, "trusted": false, "reason": "对方拒绝了配对请求"])
        self.close(reason: "已拒绝配对请求")
      }
    }
  }

  func sendJson(_ payload: String) throws {
    guard !closed, state == "connected", cipher != nil else {
      throw LanError.protocolError("当前设备尚未连接")
    }
    touchUserActivity()
    try sendEncrypted(innerType: LanFrameType.appJson, payload: Data(payload.utf8))
  }

  func sendFile(
    transferId: String,
    fileUri: String,
    fileName: String,
    mimeType: String,
    purpose: String,
    metaJson: String?
  ) throws {
    guard !closed, state == "connected", cipher != nil, let peerDeviceId = peerHello?.deviceId else {
      throw LanError.protocolError("当前设备尚未连接")
    }
    touchUserActivity()
    let url = fileURL(from: fileUri)
    let (sizeBytes, sha256) = try LanCrypto.sha256Hex(ofFile: url)

    var meta: [String: Any] = [
      "transferId": transferId,
      "fileName": fileName,
      "mimeType": mimeType,
      "sizeBytes": sizeBytes,
      "sha256": sha256,
      "purpose": purpose,
    ]
    if let metaJson { meta["metaJson"] = metaJson }

    var startedEvent: [String: Any] = [
      "type": "file_started",
      "sessionId": sessionId,
      "peerDeviceId": peerDeviceId,
      "transferId": transferId,
      "direction": "outgoing",
      "fileName": fileName,
      "mimeType": mimeType,
      "sizeBytes": sizeBytes,
      "sha256": sha256,
      "purpose": purpose,
    ]
    if let metaJson { startedEvent["metaJson"] = metaJson }
    onEvent(startedEvent)

    do {
      try sendEncryptedJson(innerType: LanFrameType.fileMeta, dict: meta)
      let handle = try FileHandle(forReadingFrom: url)
      defer { try? handle.close() }
      let idData = Data(transferId.utf8)
      guard idData.count <= 255 else { throw LanError.transferError("transferId 过长") }

      var bytesDone: Int64 = 0
      var lastProgressAt: TimeInterval = 0
      while true {
        if closed || isOutgoingCancelled(transferId) {
          throw LanError.transferError(closed ? "连接已断开" : "传输已取消")
        }
        let chunk = try handle.read(upToCount: lanFileChunkBytes) ?? Data()
        if chunk.isEmpty { break }

        var payload = Data(capacity: 1 + idData.count + chunk.count)
        payload.append(UInt8(idData.count))
        payload.append(idData)
        payload.append(chunk)
        try sendEncryptedSync(innerType: LanFrameType.fileChunk, payload: payload)
        touchUserActivity()

        bytesDone += Int64(chunk.count)
        let now = Date().timeIntervalSince1970
        if now - lastProgressAt >= 0.12 || bytesDone == sizeBytes {
          lastProgressAt = now
          onEvent([
            "type": "file_progress",
            "sessionId": sessionId,
            "peerDeviceId": peerDeviceId,
            "transferId": transferId,
            "direction": "outgoing",
            "bytesDone": bytesDone,
            "bytesTotal": sizeBytes,
          ])
        }
      }

      try sendEncryptedJson(innerType: LanFrameType.fileEnd, dict: ["transferId": transferId, "sha256": sha256])
      clearOutgoingCancelled(transferId)
      onEvent([
        "type": "file_sent",
        "sessionId": sessionId,
        "peerDeviceId": peerDeviceId,
        "transferId": transferId,
        "sizeBytes": sizeBytes,
        "sha256": sha256,
      ])
    } catch {
      clearOutgoingCancelled(transferId)
      if !closed {
        try? sendEncryptedJson(innerType: LanFrameType.fileCancel, dict: ["transferId": transferId, "reason": error.localizedDescription])
      }
      onEvent([
        "type": "file_failed",
        "sessionId": sessionId,
        "peerDeviceId": peerDeviceId,
        "transferId": transferId,
        "direction": "outgoing",
        "reason": error.localizedDescription,
      ])
      throw error
    }
  }

  func cancelTransfer(_ transferId: String) {
    transferLock.lock()
    cancelledOutgoing.insert(transferId)
    transferLock.unlock()

    queue.async { [weak self] in
      guard let self else { return }
      if let incoming = self.incomingFiles[transferId] {
        self.abortIncoming(incoming, reason: "已取消接收")
      }
      if !self.closed, self.cipher != nil {
        try? self.sendEncryptedJson(innerType: LanFrameType.fileCancel, dict: ["transferId": transferId, "reason": "对方已取消传输"])
      }
    }
  }

  func close(reason: String) {
    if closed { return }
    closed = true
    state = "disconnected"
    let pendingIncoming = Array(incomingFiles.values)
    incomingFiles.removeAll()
    for item in pendingIncoming {
      try? item.handle.close()
      try? FileManager.default.removeItem(at: item.partUrl)
      if let peerDeviceId = peerHello?.deviceId {
        onEvent([
          "type": "file_failed",
          "sessionId": sessionId,
          "peerDeviceId": peerDeviceId,
          "transferId": item.transferId,
          "direction": "incoming",
          "reason": reason,
        ])
      }
    }
    connection.cancel()
    onClosed(sessionId, peerHello?.deviceId, reason)
  }

  private func isOutgoingCancelled(_ id: String) -> Bool {
    transferLock.lock()
    defer { transferLock.unlock() }
    return cancelledOutgoing.contains(id)
  }

  private func clearOutgoingCancelled(_ id: String) {
    transferLock.lock()
    cancelledOutgoing.remove(id)
    transferLock.unlock()
  }

  private func sendHello() {
    guard let data = try? JSONEncoder().encode(localHello),
          let frame = try? LanCrypto.encodeFrame(type: LanFrameType.hello, body: data) else {
      close(reason: "握手编码失败")
      return
    }
    connection.send(content: frame, completion: .contentProcessed { [weak self] error in
      if let error { self?.close(reason: error.localizedDescription) }
    })
  }

  private func receiveLoop() {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 128 * 1024) { [weak self] data, _, isComplete, error in
      guard let self, !self.closed else { return }
      if let data, !data.isEmpty {
        self.lastActivity = Date()
        self.receiveBuffer.append(data)
        self.drainFrames()
      }
      if let error {
        self.close(reason: error.localizedDescription)
        return
      }
      if isComplete {
        self.close(reason: "连接已关闭")
        return
      }
      self.receiveLoop()
    }
  }

  private func drainFrames() {
    while receiveBuffer.count >= 4, !closed {
      let b0 = Int(receiveBuffer[receiveBuffer.startIndex])
      let b1 = Int(receiveBuffer[receiveBuffer.startIndex + 1])
      let b2 = Int(receiveBuffer[receiveBuffer.startIndex + 2])
      let b3 = Int(receiveBuffer[receiveBuffer.startIndex + 3])
      let length = (b0 << 24) | (b1 << 16) | (b2 << 8) | b3
      if length < 1 || length > lanMaxFrameBytes {
        close(reason: "收到非法帧长度")
        return
      }
      if receiveBuffer.count < 4 + length { break }
      let frameType = receiveBuffer[receiveBuffer.startIndex + 4]
      let bodyStart = receiveBuffer.startIndex + 5
      let bodyEnd = receiveBuffer.startIndex + 4 + length
      let body = receiveBuffer.subdata(in: bodyStart..<bodyEnd)
      receiveBuffer.removeSubrange(receiveBuffer.startIndex..<bodyEnd)

      if cipher == nil {
        guard frameType == LanFrameType.hello else {
          close(reason: "握手前收到非法帧")
          return
        }
        handleHello(body)
      } else {
        guard frameType == LanFrameType.encrypted else {
          close(reason: "握手后收到明文帧")
          return
        }
        handleEncrypted(body)
      }
    }
  }

  private func handleHello(_ body: Data) {
    guard let peer = try? JSONDecoder().decode(LanHelloMessage.self, from: body), peer.v == 1 else {
      close(reason: "握手数据格式无效")
      return
    }
    if peer.deviceId == localHello.deviceId {
      close(reason: "无法连接当前设备自身")
      return
    }
    peerHello = peer
    if !isInitiator {
      sendHello()
    }
    do {
      let derived = try LanCrypto.deriveSessionKeys(
        isInitiator: isInitiator,
        localIdentity: localIdentity,
        localEphemeral: localEphemeral,
        initiatorHello: isInitiator ? localHello : peer,
        responderHello: isInitiator ? peer : localHello
      )
      cipher = LanCipher(encryptKey: derived.encryptKey, decryptKey: derived.decryptKey)
      pairingCode = derived.pairingCode
      peerFingerprint = derived.peerFingerprint
    } catch {
      close(reason: error.localizedDescription)
      return
    }

    let trustedMap = trustedProvider()
    if trustedMap[peer.deviceId] == peerFingerprint {
      localAccepted = true
      localTrusted = true
      try? sendEncryptedJson(innerType: LanFrameType.pairAuth, dict: ["accepted": true, "trusted": true])
      emitSessionState()
    } else {
      state = isInitiator ? "pairing_outgoing" : "pairing_incoming"
      emitSessionState()
    }
  }

  private func handleEncrypted(_ body: Data) {
    guard let cipher else { return }
    let decrypted: (innerType: UInt8, payload: Data)
    do {
      decrypted = try cipher.decrypt(body: body)
    } catch {
      close(reason: error.localizedDescription)
      return
    }
    if decrypted.innerType != LanFrameType.ping && decrypted.innerType != LanFrameType.pong && decrypted.innerType != LanFrameType.pairAuth {
      touchUserActivity()
    }
    switch decrypted.innerType {
    case LanFrameType.pairAuth:
      handlePairAuth(decrypted.payload)
    case LanFrameType.ping:
      try? sendEncrypted(innerType: LanFrameType.pong, payload: Data())
    case LanFrameType.pong:
      break
    case LanFrameType.appJson:
      guard state == "connected", let peerDeviceId = peerHello?.deviceId, let text = String(data: decrypted.payload, encoding: .utf8) else {
        close(reason: "未完成配对前收到业务消息")
        return
      }
      onEvent(["type": "json_received", "sessionId": sessionId, "peerDeviceId": peerDeviceId, "payload": text])
    case LanFrameType.fileMeta:
      if state == "connected" { handleFileMeta(decrypted.payload) }
    case LanFrameType.fileChunk:
      if state == "connected" { handleFileChunk(decrypted.payload) }
    case LanFrameType.fileEnd:
      if state == "connected" { handleFileEnd(decrypted.payload) }
    case LanFrameType.fileCancel:
      handleFileCancel(decrypted.payload)
    default:
      break
    }
  }

  private func handlePairAuth(_ payload: Data) {
    guard let json = try? JSONSerialization.jsonObject(with: payload) as? [String: Any] else {
      close(reason: "配对确认格式无效")
      return
    }
    let accepted = json["accepted"] as? Bool ?? false
    if !accepted {
      close(reason: (json["reason"] as? String) ?? "对方拒绝了配对请求")
      return
    }
    peerAccepted = true
    peerTrusted = json["trusted"] as? Bool ?? false
    if isInitiator && !localAccepted {
      localAccepted = true
      localTrusted = peerTrusted
      if peerTrusted, let peerDeviceId = peerHello?.deviceId {
        onTrustLearned(peerDeviceId, peerFingerprint)
      }
      try? sendEncryptedJson(innerType: LanFrameType.pairAuth, dict: ["accepted": true, "trusted": localTrusted])
    }
    evaluatePairingCompletion()
  }

  private func evaluatePairingCompletion() {
    if localAccepted && peerAccepted {
      state = "connected"
      touchUserActivity()
      emitSessionState()
    }
  }

  private func handleFileMeta(_ payload: Data) {
    guard let peerDeviceId = peerHello?.deviceId,
          let json = try? JSONSerialization.jsonObject(with: payload) as? [String: Any],
          let transferId = json["transferId"] as? String,
          let fileName = json["fileName"] as? String,
          let sha256 = json["sha256"] as? String,
          let sizeNumber = json["sizeBytes"] as? NSNumber else { return }

    let sizeBytes = sizeNumber.int64Value
    let mimeType = (json["mimeType"] as? String) ?? "application/octet-stream"
    let purpose = (json["purpose"] as? String) == "sync_media" ? "sync_media" : "file"
    let metaJson = json["metaJson"] as? String

    let fm = FileManager.default
    let baseDir = purpose == "sync_media"
      ? fm.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("lan-sync-temp", isDirectory: true)
      : fm.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("lan-received", isDirectory: true)
    try? fm.createDirectory(at: baseDir, withIntermediateDirectories: true)

    let finalUrl = uniqueFileUrl(in: baseDir, desiredName: fileName)
    let partUrl = finalUrl.appendingPathExtension("\(transferId).part")
    fm.createFile(atPath: partUrl.path, contents: nil)
    guard let handle = try? FileHandle(forWritingTo: partUrl) else {
      onEvent([
        "type": "file_failed",
        "sessionId": sessionId,
        "peerDeviceId": peerDeviceId,
        "transferId": transferId,
        "direction": "incoming",
        "reason": "无法创建接收文件",
      ])
      return
    }
    incomingFiles[transferId] = IncomingFile(
      transferId: transferId,
      fileName: fileName,
      mimeType: mimeType,
      sizeBytes: sizeBytes,
      expectedSha256: sha256,
      purpose: purpose,
      metaJson: metaJson,
      partUrl: partUrl,
      finalUrl: finalUrl,
      handle: handle,
      hasher: SHA256(),
      bytesDone: 0,
      lastProgressAt: 0
    )
    var event: [String: Any] = [
      "type": "file_started",
      "sessionId": sessionId,
      "peerDeviceId": peerDeviceId,
      "transferId": transferId,
      "direction": "incoming",
      "fileName": fileName,
      "mimeType": mimeType,
      "sizeBytes": sizeBytes,
      "sha256": sha256,
      "purpose": purpose,
    ]
    if let metaJson { event["metaJson"] = metaJson }
    onEvent(event)
  }

  private func handleFileChunk(_ payload: Data) {
    guard let peerDeviceId = peerHello?.deviceId, payload.count >= 2 else { return }
    let idLen = Int(payload[0])
    guard 1 + idLen <= payload.count else { return }
    let idData = payload.subdata(in: 1..<(1 + idLen))
    guard let transferId = String(data: idData, encoding: .utf8), var incoming = incomingFiles[transferId] else { return }
    let chunk = payload.subdata(in: (1 + idLen)..<payload.count)
    do {
      try incoming.handle.write(contentsOf: chunk)
      incoming.hasher.update(data: chunk)
      incoming.bytesDone += Int64(chunk.count)
      let now = Date().timeIntervalSince1970
      if now - incoming.lastProgressAt >= 0.12 || incoming.bytesDone >= incoming.sizeBytes {
        incoming.lastProgressAt = now
        onEvent([
          "type": "file_progress",
          "sessionId": sessionId,
          "peerDeviceId": peerDeviceId,
          "transferId": transferId,
          "direction": "incoming",
          "bytesDone": incoming.bytesDone,
          "bytesTotal": incoming.sizeBytes,
        ])
      }
      incomingFiles[transferId] = incoming
    } catch {
      abortIncoming(incoming, reason: error.localizedDescription)
    }
  }

  private func handleFileEnd(_ payload: Data) {
    guard let peerDeviceId = peerHello?.deviceId,
          let json = try? JSONSerialization.jsonObject(with: payload) as? [String: Any],
          let transferId = json["transferId"] as? String,
          let incoming = incomingFiles.removeValue(forKey: transferId) else { return }
    try? incoming.handle.close()
    let actualSha = incoming.hasher.finalize().map { String(format: "%02x", $0) }.joined()
    let endSha = json["sha256"] as? String
    if incoming.bytesDone != incoming.sizeBytes || actualSha != incoming.expectedSha256 || (endSha != nil && endSha != actualSha) {
      try? FileManager.default.removeItem(at: incoming.partUrl)
      onEvent([
        "type": "file_failed",
        "sessionId": sessionId,
        "peerDeviceId": peerDeviceId,
        "transferId": transferId,
        "direction": "incoming",
        "reason": "文件完整性校验失败",
      ])
      return
    }
    do {
      try FileManager.default.moveItem(at: incoming.partUrl, to: incoming.finalUrl)
      var event: [String: Any] = [
        "type": "file_received",
        "sessionId": sessionId,
        "peerDeviceId": peerDeviceId,
        "transferId": transferId,
        "fileName": incoming.fileName,
        "mimeType": incoming.mimeType,
        "sizeBytes": incoming.sizeBytes,
        "sha256": actualSha,
        "localUri": incoming.finalUrl.absoluteString,
        "purpose": incoming.purpose,
      ]
      if let metaJson = incoming.metaJson { event["metaJson"] = metaJson }
      onEvent(event)
    } catch {
      try? FileManager.default.removeItem(at: incoming.partUrl)
      onEvent([
        "type": "file_failed",
        "sessionId": sessionId,
        "peerDeviceId": peerDeviceId,
        "transferId": transferId,
        "direction": "incoming",
        "reason": error.localizedDescription,
      ])
    }
  }

  private func handleFileCancel(_ payload: Data) {
    guard let json = try? JSONSerialization.jsonObject(with: payload) as? [String: Any],
          let transferId = json["transferId"] as? String else { return }
    transferLock.lock()
    cancelledOutgoing.insert(transferId)
    transferLock.unlock()
    if let incoming = incomingFiles[transferId] {
      abortIncoming(incoming, reason: (json["reason"] as? String) ?? "对方取消了传输")
    }
  }

  private func abortIncoming(_ incoming: IncomingFile, reason: String) {
    incomingFiles.removeValue(forKey: incoming.transferId)
    try? incoming.handle.close()
    try? FileManager.default.removeItem(at: incoming.partUrl)
    if let peerDeviceId = peerHello?.deviceId {
      onEvent([
        "type": "file_failed",
        "sessionId": sessionId,
        "peerDeviceId": peerDeviceId,
        "transferId": incoming.transferId,
        "direction": "incoming",
        "reason": reason,
      ])
    }
  }

  private func sendEncryptedJson(innerType: UInt8, dict: [String: Any]) throws {
    let data = try JSONSerialization.data(withJSONObject: dict)
    try sendEncrypted(innerType: innerType, payload: data)
  }

  private func sendEncrypted(innerType: UInt8, payload: Data) throws {
    guard let cipher else { throw LanError.cryptoError("加密通道未就绪") }
    sendOrderLock.lock()
    let frame: Data
    do {
      let encrypted = try cipher.encrypt(innerType: innerType, payload: payload)
      frame = try LanCrypto.encodeFrame(type: LanFrameType.encrypted, body: encrypted)
    } catch {
      sendOrderLock.unlock()
      throw error
    }
    connection.send(content: frame, completion: .contentProcessed { [weak self] error in
      if let error { self?.close(reason: error.localizedDescription) }
    })
    sendOrderLock.unlock()
  }

  private func sendEncryptedSync(innerType: UInt8, payload: Data) throws {
    guard let cipher else { throw LanError.cryptoError("加密通道未就绪") }
    let semaphore = DispatchSemaphore(value: 0)
    var sendError: Error?
    sendOrderLock.lock()
    let frame: Data
    do {
      let encrypted = try cipher.encrypt(innerType: innerType, payload: payload)
      frame = try LanCrypto.encodeFrame(type: LanFrameType.encrypted, body: encrypted)
    } catch {
      sendOrderLock.unlock()
      throw error
    }
    connection.send(content: frame, completion: .contentProcessed { error in
      sendError = error
      semaphore.signal()
    })
    sendOrderLock.unlock()
    semaphore.wait()
    if let sendError { throw sendError }
  }

  func sessionInfo() -> [String: Any]? {
    guard let peer = peerHello else { return nil }
    let trusted = trustedProvider()[peer.deviceId] == peerFingerprint
    return [
      "sessionId": sessionId,
      "peerDeviceId": peer.deviceId,
      "peerDeviceName": peer.deviceName,
      "peerPlatform": normalizePlatform(peer.platform),
      "peerAppVersion": peer.appVersion,
      "peerHost": peerHost,
      "peerPort": peerPort,
      "peerFingerprint": peerFingerprint,
      "state": state,
      "pairingCode": pairingCode as Any,
      "trusted": trusted,
      "isInitiator": isInitiator,
    ]
  }

  private func emitSessionState() {
    guard let info = sessionInfo() else { return }
    onSessionState(info)
  }

  private func touchUserActivity() {
    userActivityLock.lock()
    lastUserActivityAt = Date()
    userActivityLock.unlock()
  }

  private func idleTime(now: Date) -> TimeInterval {
    userActivityLock.lock()
    defer { userActivityLock.unlock() }
    return now.timeIntervalSince(lastUserActivityAt)
  }

  private func normalizePlatform(_ raw: String) -> String {
    switch raw {
    case "ios", "android", "macos", "windows", "linux": return raw
    default: return "unknown"
    }
  }

  private func uniqueFileUrl(in dir: URL, desiredName: String) -> URL {
    let base = (desiredName as NSString).lastPathComponent
      .replacingOccurrences(of: "[\\\\/:*?\"<>|\\x00-\\x1f]", with: "_", options: .regularExpression)
    let safe = base.isEmpty ? "file.bin" : String(base.prefix(180))
    let ext = (safe as NSString).pathExtension
    let stem = (safe as NSString).deletingPathExtension
    var candidate = dir.appendingPathComponent(safe)
    var index = 1
    while FileManager.default.fileExists(atPath: candidate.path) {
      let name = ext.isEmpty ? "\(stem)-\(index)" : "\(stem)-\(index).\(ext)"
      candidate = dir.appendingPathComponent(name)
      index += 1
    }
    return candidate
  }

  private func fileURL(from uri: String) -> URL {
    if uri.hasPrefix("file://"), let url = URL(string: uri) {
      return url
    }
    return URL(fileURLWithPath: uri)
  }
}
