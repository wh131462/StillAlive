package com.eternalheart.stillalive.lansync

import android.content.Context
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

private const val LAN_EVENT_NAME = "onLanEvent"

class StillAliveLanSyncModule : Module() {
  private val sessions = ConcurrentHashMap<String, LanConnection>()
  private val trustedDevices = ConcurrentHashMap<String, String>()
  private val transferPool = Executors.newCachedThreadPool()
  private val addressLock = Any()

  @Volatile private var serverSocket: ServerSocket? = null
  @Volatile private var discovery: LanDiscovery? = null
  @Volatile private var connectivityManager: ConnectivityManager? = null
  @Volatile private var networkCallback: ConnectivityManager.NetworkCallback? = null
  @Volatile private var lastAddresses: List<String> = emptyList()
  @Volatile private var heartbeatScheduler: ScheduledExecutorService? = null
  @Volatile private var acceptThread: Thread? = null

  @Volatile private var deviceId = ""
  @Volatile private var deviceName = ""
  @Volatile private var platform = "android"
  @Volatile private var appVersion = ""
  @Volatile private var identityKey: LanKeyPair? = null
  @Volatile private var port = 0

  override fun definition() = ModuleDefinition {
    Name("StillAliveLanSync")
    Events(LAN_EVENT_NAME)

    AsyncFunction("generateIdentityKeyPairAsync") {
      val pair = LanCrypto.generateKeyPair()
      mapOf(
        "privateKeyBase64" to pair.privateKeyBase64,
        "publicKeyBase64" to pair.publicKeyBase64,
      )
    }

    AsyncFunction("startAsync") { config: Map<String, Any?> ->
      startServer(config)
    }

    AsyncFunction("stopAsync") {
      stopServer()
    }

    AsyncFunction("getNodeInfoAsync") {
      nodeInfo()
    }

    AsyncFunction("getSessionsAsync") {
      sessions.values.mapNotNull { it.sessionInfo() }
    }

    AsyncFunction("refreshDiscoveryAsync") {
      checkAddressChange(forceRefreshDiscovery = true)
    }

    AsyncFunction("connectAsync") { host: String, targetPort: Int ->
      connectToPeer(host, targetPort)
    }

    AsyncFunction("respondPairingAsync") { sessionId: String, accept: Boolean, trust: Boolean ->
      sessions[sessionId]?.respondPairing(accept, trust)
    }

    AsyncFunction("disconnectAsync") { sessionId: String ->
      sessions[sessionId]?.close("已主动断开连接")
    }

    AsyncFunction("sendJsonAsync") { sessionId: String, payload: String ->
      val session = sessions[sessionId] ?: throw IllegalStateException("当前设备尚未连接")
      session.sendJson(payload)
    }

    AsyncFunction("sendFileAsync") { request: Map<String, Any?> ->
      val sessionId = request["sessionId"] as? String ?: throw IllegalArgumentException("缺少 sessionId")
      val transferId = request["transferId"] as? String ?: throw IllegalArgumentException("缺少 transferId")
      val fileUri = request["fileUri"] as? String ?: throw IllegalArgumentException("缺少 fileUri")
      val fileName = request["fileName"] as? String ?: throw IllegalArgumentException("缺少 fileName")
      val mimeType = request["mimeType"] as? String ?: "application/octet-stream"
      val purpose = if (request["purpose"] as? String == "sync_media") "sync_media" else "file"
      val metaJson = request["metaJson"] as? String
      val session = sessions[sessionId] ?: throw IllegalStateException("当前设备尚未连接")
      session.sendFile(transferId, fileUri, fileName, mimeType, purpose, metaJson)
    }

    AsyncFunction("cancelTransferAsync") { sessionId: String, transferId: String ->
      sessions[sessionId]?.cancelTransfer(transferId)
    }

    AsyncFunction("setTrustedDevicesAsync") { devices: Map<String, String> ->
      trustedDevices.clear()
      trustedDevices.putAll(devices)
    }

    OnDestroy {
      stopServer()
      transferPool.shutdownNow()
    }
  }

  private fun requireContext() = appContext.reactContext ?: throw IllegalStateException("应用上下文不可用")

  private fun startServer(config: Map<String, Any?>): Map<String, Any?> {
    stopServer()
    val nextDeviceId = config["deviceId"] as? String ?: throw IllegalArgumentException("缺少 deviceId")
    val nextDeviceName = config["deviceName"] as? String ?: "仍在设备"
    val privB64 = config["identityPrivateKeyBase64"] as? String ?: throw IllegalArgumentException("缺少私钥")
    val pubB64 = config["identityPublicKeyBase64"] as? String ?: throw IllegalArgumentException("缺少公钥")
    val keyPair = LanCrypto.loadKeyPair(privB64, pubB64)

    deviceId = nextDeviceId
    deviceName = nextDeviceName
    platform = config["platform"] as? String ?: "android"
    appVersion = config["appVersion"] as? String ?: ""
    identityKey = keyPair

    trustedDevices.clear()
    @Suppress("UNCHECKED_CAST")
    val rawTrusted = config["trustedDevices"] as? Map<String, Any?>
    rawTrusted?.forEach { (k, v) ->
      if (v is String) trustedDevices[k] = v
    }

    val preferredPort = (config["preferredPort"] as? Number)?.toInt() ?: 0
    val socket = try {
      ServerSocket().apply {
        reuseAddress = true
        bind(InetSocketAddress("0.0.0.0", if (preferredPort in 1..65535) preferredPort else 0))
      }
    } catch (_: Exception) {
      ServerSocket().apply {
        reuseAddress = true
        bind(InetSocketAddress("0.0.0.0", 0))
      }
    }
    serverSocket = socket
    port = socket.localPort

    acceptThread = Thread({
      while (!socket.isClosed) {
        try {
          val client = socket.accept()
          val remoteHost = client.inetAddress?.hostAddress ?: ""
          attachSocket(client, isInitiator = false, remoteHost, client.port)
        } catch (_: Exception) {
          if (socket.isClosed) break
        }
      }
    }, "stillalive-lan-accept").apply { isDaemon = true; start() }

    val disc = LanDiscovery(
      context = requireContext(),
      deviceId = deviceId,
      deviceName = deviceName,
      platform = platform,
      appVersion = appVersion,
      port = port,
      onPeerDiscovered = { peer -> emitEvent(mapOf("type" to "peer_discovered", "peer" to peer)) },
      onPeerLost = { lostId -> emitEvent(mapOf("type" to "peer_lost", "deviceId" to lostId)) },
    )
    discovery = disc
    disc.start()

    synchronized(addressLock) {
      lastAddresses = LanDiscovery.localIPv4Addresses()
    }
    registerNetworkCallback()

    val scheduler = Executors.newSingleThreadScheduledExecutor()
    scheduler.scheduleWithFixedDelay({
      checkAddressChange(forceRefreshDiscovery = false)
      val now = System.currentTimeMillis()
      sessions.values.toList().forEach { it.checkHeartbeat(now) }
    }, 15, 15, TimeUnit.SECONDS)
    heartbeatScheduler = scheduler

    val info = nodeInfo()!!
    emitEvent(mapOf("type" to "node_state", "node" to info))
    return info
  }

  private fun stopServer() {
    heartbeatScheduler?.shutdownNow()
    heartbeatScheduler = null
    unregisterNetworkCallback()
    synchronized(addressLock) {
      lastAddresses = emptyList()
    }
    discovery?.stop()
    discovery = null
    try {
      serverSocket?.close()
    } catch (_: Exception) {
      // ignore
    }
    serverSocket = null
    acceptThread = null
    port = 0

    sessions.values.toList().forEach { it.close("服务已停止") }
    sessions.clear()

    nodeInfo()?.let { emitEvent(mapOf("type" to "node_state", "node" to it)) }
  }

  private fun connectToPeer(host: String, targetPort: Int) {
    require(serverSocket != null && identityKey != null) { "请先开启局域网服务" }
    val trimmed = host.trim()
    require(trimmed.isNotEmpty() && targetPort in 1..65535) { "请输入有效的 IP 地址和端口" }
    val client = Socket()
    client.connect(InetSocketAddress(trimmed, targetPort), 8_000)
    attachSocket(client, isInitiator = true, trimmed, targetPort)
  }

  private fun attachSocket(socket: Socket, isInitiator: Boolean, peerHost: String, peerPort: Int) {
    val activeKey = identityKey ?: run {
      try { socket.close() } catch (_: Exception) {}
      return
    }
    val sessionId = "lan_${UUID.randomUUID().toString().lowercase()}"
    val connection = LanConnection(
      sessionId = sessionId,
      context = requireContext(),
      socket = socket,
      isInitiator = isInitiator,
      peerHost = peerHost,
      peerPort = peerPort,
      localIdentity = activeKey,
      deviceId = deviceId,
      deviceName = deviceName,
      platform = platform,
      appVersion = appVersion,
      trustedProvider = { HashMap(trustedDevices) },
      onTrustLearned = { id, fp -> trustedDevices[id] = fp },
      onSessionState = { info -> emitEvent(mapOf("type" to "session_state", "session" to info)) },
      onEvent = { event -> emitEvent(event) },
      onClosed = { closedId, peerDeviceId, reason ->
        sessions.remove(closedId)
        emitEvent(
          mapOf(
            "type" to "session_closed",
            "sessionId" to closedId,
            "peerDeviceId" to peerDeviceId,
            "reason" to reason,
          ),
        )
      },
    )
    sessions[sessionId] = connection
    connection.start()
  }

  private fun registerNetworkCallback() {
    val cm = try {
      requireContext().getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
    } catch (_: Exception) {
      null
    } ?: return
    val callback = object : ConnectivityManager.NetworkCallback() {
      override fun onAvailable(network: Network) {
        checkAddressChange(forceRefreshDiscovery = true)
      }

      override fun onLinkPropertiesChanged(network: Network, linkProperties: LinkProperties) {
        checkAddressChange(forceRefreshDiscovery = true)
      }

      override fun onLost(network: Network) {
        checkAddressChange(forceRefreshDiscovery = true)
      }
    }
    try {
      cm.registerDefaultNetworkCallback(callback)
      connectivityManager = cm
      networkCallback = callback
    } catch (_: Exception) {
      // ignore
    }
  }

  private fun unregisterNetworkCallback() {
    val cm = connectivityManager
    val callback = networkCallback
    connectivityManager = null
    networkCallback = null
    if (cm != null && callback != null) {
      try {
        cm.unregisterNetworkCallback(callback)
      } catch (_: Exception) {
        // ignore
      }
    }
  }

  private fun checkAddressChange(forceRefreshDiscovery: Boolean) {
    if (serverSocket == null) return
    val current = LanDiscovery.localIPv4Addresses()
    val changed = synchronized(addressLock) {
      if (current != lastAddresses) {
        lastAddresses = current
        true
      } else {
        false
      }
    }
    if (changed) {
      nodeInfo()?.let { emitEvent(mapOf("type" to "node_state", "node" to it)) }
      discovery?.refresh()
    } else if (forceRefreshDiscovery) {
      discovery?.refresh()
    }
  }

  private fun nodeInfo(): Map<String, Any?>? {
    val activeKey = identityKey ?: return null
    return mapOf(
      "running" to (serverSocket != null),
      "deviceId" to deviceId,
      "deviceName" to deviceName,
      "platform" to platform,
      "appVersion" to appVersion,
      "port" to port,
      "addresses" to LanDiscovery.localIPv4Addresses(),
      "fingerprint" to LanCrypto.fingerprint(activeKey.publicKeyBase64),
    )
  }

  private fun emitEvent(event: Map<String, Any?>) {
    sendEvent(LAN_EVENT_NAME, event)
  }
}
