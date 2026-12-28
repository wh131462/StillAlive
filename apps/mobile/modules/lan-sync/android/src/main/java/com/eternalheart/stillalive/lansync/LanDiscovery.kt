package com.eternalheart.stillalive.lansync

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

private const val SERVICE_TYPE = "_stillalive._tcp."
private const val BEACON_PORT = 42425
private const val BEACON_MAGIC = "STILLALIVE_LAN_V1"

class LanDiscovery(
  private val context: Context,
  private val deviceId: String,
  private val deviceName: String,
  private val platform: String,
  private val appVersion: String,
  private val port: Int,
  private val onPeerDiscovered: (Map<String, Any?>) -> Unit,
  private val onPeerLost: (String) -> Unit,
) {
  private val nsdManager = context.getSystemService(Context.NSD_SERVICE) as? NsdManager
  private val wifiManager = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
  private var multicastLock: WifiManager.MulticastLock? = null
  private var registrationListener: NsdManager.RegistrationListener? = null
  private var discoveryListener: NsdManager.DiscoveryListener? = null
  private var beaconSocket: DatagramSocket? = null
  private val running = AtomicBoolean(false)
  private val serviceIdMap = ConcurrentHashMap<String, String>()
  private val lastSeenMap = ConcurrentHashMap<String, Long>()
  private var announceThread: Thread? = null
  private var listenThread: Thread? = null

  fun start() {
    if (!running.compareAndSet(false, true)) return
    try {
      multicastLock = wifiManager?.createMulticastLock("stillalive-lan-mdns")?.apply {
        setReferenceCounted(false)
        acquire()
      }
    } catch (_: Exception) {
      // ignore
    }
    startNsd()
    startBeacon()
  }

  fun refresh() {
    if (!running.get()) return
    Thread {
      sendBeacon(probe = true)
      sendBeacon(probe = false)
    }.apply { isDaemon = true }.start()
  }

  fun stop() {
    if (!running.compareAndSet(true, false)) return
    try {
      registrationListener?.let { nsdManager?.unregisterService(it) }
    } catch (_: Exception) {
      // ignore
    }
    try {
      discoveryListener?.let { nsdManager?.stopServiceDiscovery(it) }
    } catch (_: Exception) {
      // ignore
    }
    registrationListener = null
    discoveryListener = null
    try {
      beaconSocket?.close()
    } catch (_: Exception) {
      // ignore
    }
    beaconSocket = null
    try {
      if (multicastLock?.isHeld == true) multicastLock?.release()
    } catch (_: Exception) {
      // ignore
    }
    multicastLock = null
    serviceIdMap.clear()
    lastSeenMap.clear()
  }

  private fun startNsd() {
    val manager = nsdManager ?: return
    val regInfo = NsdServiceInfo().apply {
      serviceName = "stillalive-${deviceId.take(12)}"
      serviceType = SERVICE_TYPE
      this.port = this@LanDiscovery.port
      setAttribute("v", "1")
      setAttribute("id", deviceId)
      setAttribute("name", deviceName)
      setAttribute("pf", platform)
      setAttribute("av", appVersion)
    }
    val regListener = object : NsdManager.RegistrationListener {
      override fun onServiceRegistered(serviceInfo: NsdServiceInfo) = Unit
      override fun onRegistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) = Unit
      override fun onServiceUnregistered(serviceInfo: NsdServiceInfo) = Unit
      override fun onUnregistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) = Unit
    }
    registrationListener = regListener
    try {
      manager.registerService(regInfo, NsdManager.PROTOCOL_DNS_SD, regListener)
    } catch (_: Exception) {
      // ignore
    }

    val discListener = object : NsdManager.DiscoveryListener {
      override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) = Unit
      override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) = Unit
      override fun onDiscoveryStarted(serviceType: String) = Unit
      override fun onDiscoveryStopped(serviceType: String) = Unit
      override fun onServiceFound(serviceInfo: NsdServiceInfo) {
        if (!serviceInfo.serviceType.contains("_stillalive")) return
        try {
          manager.resolveService(serviceInfo, object : NsdManager.ResolveListener {
            override fun onResolveFailed(info: NsdServiceInfo, errorCode: Int) = Unit
            override fun onServiceResolved(resolved: NsdServiceInfo) {
              val attrs = resolved.attributes
              fun attr(key: String): String? = attrs[key]?.let { String(it, Charsets.UTF_8) }
              val peerId = attr("id") ?: return
              if (peerId.isEmpty() || peerId == deviceId) return
              val host = resolved.host?.hostAddress ?: return
              if (resolved.port <= 0) return
              serviceIdMap[resolved.serviceName] = peerId
              emitPeer(
                deviceId = peerId,
                deviceName = attr("name") ?: resolved.serviceName,
                platform = attr("pf") ?: "unknown",
                appVersion = attr("av") ?: "",
                host = host,
                port = resolved.port,
              )
            }
          })
        } catch (_: Exception) {
          // ignore
        }
      }

      override fun onServiceLost(serviceInfo: NsdServiceInfo) {
        val peerId = serviceIdMap.remove(serviceInfo.serviceName) ?: return
        lastSeenMap.remove(peerId)
        onPeerLost(peerId)
      }
    }
    discoveryListener = discListener
    try {
      manager.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, discListener)
    } catch (_: Exception) {
      // ignore
    }
  }

  private fun startBeacon() {
    try {
      val socket = DatagramSocket(null).apply {
        reuseAddress = true
        broadcast = true
        bind(InetSocketAddress(BEACON_PORT))
      }
      beaconSocket = socket
      listenThread = Thread({
        val buffer = ByteArray(2048)
        while (running.get() && !socket.isClosed) {
          try {
            val packet = DatagramPacket(buffer, buffer.size)
            socket.receive(packet)
            val text = String(packet.data, 0, packet.length, Charsets.UTF_8)
            val json = JSONObject(text)
            if (json.optString("magic") != BEACON_MAGIC) continue
            val senderId = json.optString("id", "")
            if (senderId == deviceId) continue
            if (json.optBoolean("probe", false)) {
              sendBeacon(probe = false)
              continue
            }
            val peerPort = json.optInt("port", 0)
            val senderHost = packet.address?.hostAddress ?: continue
            if (senderId.isEmpty() || peerPort <= 0 || peerPort > 65535) continue
            emitPeer(
              deviceId = senderId,
              deviceName = json.optString("name", "仍在设备"),
              platform = json.optString("pf", "unknown"),
              appVersion = json.optString("av", ""),
              host = senderHost,
              port = peerPort,
            )
          } catch (_: Exception) {
            if (!running.get()) break
          }
        }
      }, "stillalive-lan-beacon-rx").apply { isDaemon = true; start() }

      announceThread = Thread({
        sendBeacon(probe = true)
        while (running.get()) {
          sendBeacon(probe = false)
          val now = System.currentTimeMillis()
          for ((peerId, lastSeen) in lastSeenMap.entries.toList()) {
            if (now - lastSeen > 30_000L) {
              lastSeenMap.remove(peerId)
              onPeerLost(peerId)
            }
          }
          try {
            Thread.sleep(8_000L)
          } catch (_: InterruptedException) {
            break
          }
        }
      }, "stillalive-lan-beacon-tx").apply { isDaemon = true; start() }
    } catch (_: Exception) {
      // NSD 仍可独立工作。
    }
  }

  private fun sendBeacon(probe: Boolean) {
    val socket = beaconSocket ?: return
    if (socket.isClosed) return
    val json = if (probe) {
      JSONObject().put("magic", BEACON_MAGIC).put("probe", true).put("id", deviceId)
    } else {
      JSONObject()
        .put("magic", BEACON_MAGIC)
        .put("v", 1)
        .put("id", deviceId)
        .put("name", deviceName)
        .put("pf", platform)
        .put("av", appVersion)
        .put("port", port)
    }
    val bytes = json.toString().toByteArray(Charsets.UTF_8)
    for (target in broadcastTargets()) {
      try {
        socket.send(DatagramPacket(bytes, bytes.size, target, BEACON_PORT))
      } catch (_: Exception) {
        // ignore
      }
    }
  }

  private fun emitPeer(
    deviceId: String,
    deviceName: String,
    platform: String,
    appVersion: String,
    host: String,
    port: Int,
  ) {
    lastSeenMap[deviceId] = System.currentTimeMillis()
    val normalizedPlatform = when (platform) {
      "ios", "android", "macos", "windows", "linux" -> platform
      else -> "unknown"
    }
    onPeerDiscovered(
      mapOf(
        "deviceId" to deviceId,
        "deviceName" to deviceName,
        "platform" to normalizedPlatform,
        "appVersion" to appVersion,
        "host" to host,
        "port" to port,
        "lastSeenAt" to isoNow(),
      ),
    )
  }

  companion object {
    fun localIPv4Addresses(): List<String> {
      val result = mutableListOf<String>()
      try {
        val interfaces = NetworkInterface.getNetworkInterfaces() ?: return result
        while (interfaces.hasMoreElements()) {
          val nif = interfaces.nextElement()
          if (!nif.isUp || nif.isLoopback) continue
          val addrs = nif.inetAddresses
          while (addrs.hasMoreElements()) {
            val addr = addrs.nextElement()
            if (addr is Inet4Address && !addr.isLoopbackAddress) {
              val ip = addr.hostAddress ?: continue
              if (!ip.startsWith("169.254.") && !result.contains(ip)) {
                result.add(ip)
              }
            }
          }
        }
      } catch (_: Exception) {
        // ignore
      }
      return result
    }

    private fun broadcastTargets(): List<InetAddress> {
      val targets = mutableSetOf<InetAddress>()
      try {
        targets.add(InetAddress.getByName("255.255.255.255"))
        val interfaces = NetworkInterface.getNetworkInterfaces() ?: return targets.toList()
        while (interfaces.hasMoreElements()) {
          val nif = interfaces.nextElement()
          if (!nif.isUp || nif.isLoopback) continue
          for (ia in nif.interfaceAddresses) {
            val bcast = ia.broadcast ?: continue
            if (bcast is Inet4Address) targets.add(bcast)
          }
        }
      } catch (_: Exception) {
        // ignore
      }
      return targets.toList()
    }

    private fun isoNow(): String {
      val sdf = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
      sdf.timeZone = TimeZone.getTimeZone("UTC")
      return sdf.format(Date())
    }
  }
}
