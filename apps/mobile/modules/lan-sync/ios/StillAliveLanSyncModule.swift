import ExpoModulesCore
import Foundation
import Network

public final class StillAliveLanSyncModule: Module {
  private let queue = DispatchQueue(label: "com.eternalheart.stillalive.lansync", qos: .userInitiated)
  private let transferQueue = DispatchQueue(label: "com.eternalheart.stillalive.lansync.transfer", qos: .utility, attributes: .concurrent)

  private var listener: NWListener?
  private var discovery: LanDiscovery?
  private var pathMonitor: NWPathMonitor?
  private var heartbeatTimer: DispatchSourceTimer?
  private var sessions: [String: LanConnection] = [:]
  private var lastAddresses: [String] = []

  private var deviceId = ""
  private var deviceName = ""
  private var platform = "ios"
  private var appVersion = ""
  private var identityKey: LanKeyPair?
  private var trustedDevices: [String: String] = [:]
  private var port = 0

  public func definition() -> ModuleDefinition {
    Name("StillAliveLanSync")
    Events("onLanEvent")

    AsyncFunction("generateIdentityKeyPairAsync") { () -> [String: String] in
      let pair = LanKeyPair.generate()
      return [
        "privateKeyBase64": pair.privateKeyBase64,
        "publicKeyBase64": pair.publicKeyBase64,
      ]
    }

    AsyncFunction("startAsync") { (config: [String: Any]) throws -> [String: Any] in
      try self.startServer(config: config)
    }

    AsyncFunction("stopAsync") {
      self.stopServer()
    }

    AsyncFunction("getNodeInfoAsync") { () -> [String: Any]? in
      self.nodeInfo()
    }

    AsyncFunction("getSessionsAsync") { () -> [[String: Any]] in
      var result: [[String: Any]] = []
      self.queue.sync {
        result = self.sessions.values.compactMap { $0.sessionInfo() }
      }
      return result
    }

    AsyncFunction("refreshDiscoveryAsync") {
      self.queue.async {
        self.checkAddressChange(forceRefreshDiscovery: true)
      }
    }

    AsyncFunction("connectAsync") { (host: String, port: Int) throws in
      try self.connectToPeer(host: host, port: port)
    }

    AsyncFunction("respondPairingAsync") { (sessionId: String, accept: Bool, trust: Bool) in
      self.queue.async {
        self.sessions[sessionId]?.respondPairing(accept: accept, trust: trust)
      }
    }

    AsyncFunction("disconnectAsync") { (sessionId: String) in
      self.queue.async {
        self.sessions[sessionId]?.close(reason: "已主动断开连接")
      }
    }

    AsyncFunction("sendJsonAsync") { (sessionId: String, payload: String) throws in
      var thrown: Error?
      self.queue.sync {
        guard let session = self.sessions[sessionId] else {
          thrown = LanError.protocolError("当前设备尚未连接")
          return
        }
        do {
          try session.sendJson(payload)
        } catch {
          thrown = error
        }
      }
      if let thrown { throw thrown }
    }

    AsyncFunction("sendFileAsync") { (request: [String: Any], promise: Promise) in
      guard let sessionId = request["sessionId"] as? String,
            let transferId = request["transferId"] as? String,
            let fileUri = request["fileUri"] as? String,
            let fileName = request["fileName"] as? String else {
        promise.reject(LanError.transferError("文件发送参数无效"))
        return
      }
      let mimeType = (request["mimeType"] as? String) ?? "application/octet-stream"
      let purpose = (request["purpose"] as? String) == "sync_media" ? "sync_media" : "file"
      let metaJson = request["metaJson"] as? String

      var target: LanConnection?
      self.queue.sync { target = self.sessions[sessionId] }
      guard let session = target else {
        promise.reject(LanError.protocolError("当前设备尚未连接"))
        return
      }
      self.transferQueue.async {
        do {
          try session.sendFile(
            transferId: transferId,
            fileUri: fileUri,
            fileName: fileName,
            mimeType: mimeType,
            purpose: purpose,
            metaJson: metaJson
          )
          promise.resolve(nil)
        } catch {
          promise.reject(error)
        }
      }
    }

    AsyncFunction("cancelTransferAsync") { (sessionId: String, transferId: String) in
      self.queue.async {
        self.sessions[sessionId]?.cancelTransfer(transferId)
      }
    }

    AsyncFunction("setTrustedDevicesAsync") { (devices: [String: String]) in
      self.queue.async {
        self.trustedDevices = devices
      }
    }

    OnDestroy {
      self.stopServer()
    }
  }

  private func startServer(config: [String: Any]) throws -> [String: Any] {
    stopServer()
    guard let deviceId = config["deviceId"] as? String,
          let deviceName = config["deviceName"] as? String,
          let privB64 = config["identityPrivateKeyBase64"] as? String,
          let pubB64 = config["identityPublicKeyBase64"] as? String else {
      throw LanError.invalidKey("局域网服务配置不完整")
    }
    let keyPair = try LanKeyPair.load(privateKeyBase64: privB64, publicKeyBase64: pubB64)
    self.deviceId = deviceId
    self.deviceName = deviceName
    self.platform = (config["platform"] as? String) ?? "ios"
    self.appVersion = (config["appVersion"] as? String) ?? ""
    self.identityKey = keyPair
    self.trustedDevices = (config["trustedDevices"] as? [String: String]) ?? [:]

    let params = NWParameters.tcp
    params.includePeerToPeer = true
    let tcpOptions = NWProtocolTCP.Options()
    tcpOptions.noDelay = true
    params.defaultProtocolStack.transportProtocol = tcpOptions

    let preferred = (config["preferredPort"] as? Int) ?? 0
    let nwListener: NWListener
    if preferred > 0 && preferred <= 65535, let nwPort = NWEndpoint.Port(rawValue: UInt16(preferred)) {
      nwListener = (try? NWListener(using: params, on: nwPort)) ?? (try NWListener(using: params))
    } else {
      nwListener = try NWListener(using: params)
    }

    var txt = NWTXTRecord()
    txt["v"] = "1"
    txt["id"] = deviceId
    txt["name"] = deviceName
    txt["pf"] = self.platform
    txt["av"] = self.appVersion
    nwListener.service = NWListener.Service(name: "stillalive-\(deviceId.prefix(12))", type: "_stillalive._tcp", txtRecord: txt)

    let readySemaphore = DispatchSemaphore(value: 0)
    var startError: Error?
    nwListener.stateUpdateHandler = { [weak self] state in
      guard let self else { return }
      switch state {
      case .ready:
        self.port = Int(nwListener.port?.rawValue ?? 0)
        readySemaphore.signal()
      case .failed(let error):
        startError = error
        readySemaphore.signal()
        self.sendEvent("onLanEvent", ["type": "error", "message": error.localizedDescription])
      default:
        break
      }
    }
    nwListener.newConnectionHandler = { [weak self] nwConn in
      guard let self else { return }
      let host = self.extractHost(from: nwConn.endpoint)
      let peerPort = self.extractPort(from: nwConn.endpoint)
      self.attachConnection(nwConn, isInitiator: false, peerHost: host, peerPort: peerPort)
    }
    self.listener = nwListener
    nwListener.start(queue: queue)
    _ = readySemaphore.wait(timeout: .now() + 5)
    if let startError { throw startError }

    let disc = LanDiscovery(
      localDeviceId: deviceId,
      onPeerDiscovered: { [weak self] peer in
        self?.sendEvent("onLanEvent", ["type": "peer_discovered", "peer": peer])
      },
      onPeerLost: { [weak self] lostId in
        self?.sendEvent("onLanEvent", ["type": "peer_lost", "deviceId": lostId])
      }
    )
    self.discovery = disc
    disc.start()

    self.lastAddresses = LanDiscovery.localIPv4Addresses()
    let monitor = NWPathMonitor()
    monitor.pathUpdateHandler = { [weak self] _ in
      guard let self else { return }
      self.checkAddressChange(forceRefreshDiscovery: true)
      self.queue.asyncAfter(deadline: .now() + 0.35) { [weak self] in
        self?.checkAddressChange(forceRefreshDiscovery: false)
      }
    }
    self.pathMonitor = monitor
    monitor.start(queue: queue)

    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now() + 15, repeating: 15)
    timer.setEventHandler { [weak self] in
      guard let self else { return }
      self.checkAddressChange(forceRefreshDiscovery: false)
      let now = Date()
      for session in self.sessions.values {
        session.checkHeartbeat(now: now)
      }
    }
    heartbeatTimer = timer
    timer.resume()

    let info = nodeInfo() ?? [:]
    sendEvent("onLanEvent", ["type": "node_state", "node": info])
    return info
  }

  private func stopServer() {
    heartbeatTimer?.cancel()
    heartbeatTimer = nil
    pathMonitor?.cancel()
    pathMonitor = nil
    lastAddresses = []
    discovery?.stop()
    discovery = nil
    listener?.cancel()
    listener = nil
    port = 0

    let currentSessions = Array(sessions.values)
    sessions.removeAll()
    for session in currentSessions {
      session.close(reason: "服务已停止")
    }
    if let info = nodeInfo() {
      sendEvent("onLanEvent", ["type": "node_state", "node": info])
    }
  }

  private func connectToPeer(host: String, port: Int) throws {
    guard listener != nil, identityKey != nil else {
      throw LanError.protocolError("请先开启局域网服务")
    }
    guard let nwPort = NWEndpoint.Port(rawValue: UInt16(port)), !host.trimmingCharacters(in: .whitespaces).isEmpty else {
      throw LanError.protocolError("请输入有效的 IP 地址和端口")
    }
    let params = NWParameters.tcp
    let tcpOptions = NWProtocolTCP.Options()
    tcpOptions.noDelay = true
    params.defaultProtocolStack.transportProtocol = tcpOptions
    let conn = NWConnection(host: NWEndpoint.Host(host.trimmingCharacters(in: .whitespaces)), port: nwPort, using: params)
    attachConnection(conn, isInitiator: true, peerHost: host.trimmingCharacters(in: .whitespaces), peerPort: port)
  }

  private func attachConnection(_ nwConn: NWConnection, isInitiator: Bool, peerHost: String, peerPort: Int) {
    guard let identityKey else {
      nwConn.cancel()
      return
    }
    let sessionId = "lan_\(UUID().uuidString.lowercased())"
    let session = LanConnection(
      sessionId: sessionId,
      connection: nwConn,
      isInitiator: isInitiator,
      peerHost: peerHost,
      peerPort: peerPort,
      localIdentity: identityKey,
      deviceId: deviceId,
      deviceName: deviceName,
      platform: platform,
      appVersion: appVersion,
      queue: queue,
      trustedProvider: { [weak self] in self?.trustedDevices ?? [:] },
      onTrustLearned: { [weak self] peerId, fp in self?.trustedDevices[peerId] = fp },
      onSessionState: { [weak self] info in
        self?.sendEvent("onLanEvent", ["type": "session_state", "session": info])
      },
      onEvent: { [weak self] event in
        self?.sendEvent("onLanEvent", event)
      },
      onClosed: { [weak self] closedId, peerDeviceId, reason in
        self?.sessions.removeValue(forKey: closedId)
        var payload: [String: Any] = ["type": "session_closed", "sessionId": closedId, "reason": reason]
        if let peerDeviceId { payload["peerDeviceId"] = peerDeviceId }
        self?.sendEvent("onLanEvent", payload)
      }
    )
    sessions[sessionId] = session
    session.start()
  }

  private func checkAddressChange(forceRefreshDiscovery: Bool) {
    guard listener != nil else { return }
    let current = LanDiscovery.localIPv4Addresses()
    let changed = current != lastAddresses
    if changed {
      lastAddresses = current
      if let info = nodeInfo() {
        sendEvent("onLanEvent", ["type": "node_state", "node": info])
      }
      discovery?.refresh()
    } else if forceRefreshDiscovery {
      discovery?.refresh()
    }
  }

  private func nodeInfo() -> [String: Any]? {
    guard let identityKey else { return nil }
    return [
      "running": listener != nil,
      "deviceId": deviceId,
      "deviceName": deviceName,
      "platform": platform,
      "appVersion": appVersion,
      "port": port,
      "addresses": LanDiscovery.localIPv4Addresses(),
      "fingerprint": LanCrypto.fingerprint(forPublicKeyBase64: identityKey.publicKeyBase64),
    ]
  }

  private func extractHost(from endpoint: NWEndpoint) -> String {
    if case let .hostPort(host, _) = endpoint {
      let raw = "\(host)"
      return raw.replacingOccurrences(of: "%.*$", with: "", options: .regularExpression)
    }
    return ""
  }

  private func extractPort(from endpoint: NWEndpoint) -> Int {
    if case let .hostPort(_, port) = endpoint {
      return Int(port.rawValue)
    }
    return 0
  }
}
