import Foundation
import Darwin

final class LanDiscovery: NSObject, NetServiceBrowserDelegate, NetServiceDelegate {
  private let localDeviceId: String
  private let onPeerDiscovered: ([String: Any]) -> Void
  private let onPeerLost: (String) -> Void
  private let browser = NetServiceBrowser()
  private var resolving: [NetService] = []
  private var serviceDeviceIds: [NetService: String] = [:]

  init(
    localDeviceId: String,
    onPeerDiscovered: @escaping ([String: Any]) -> Void,
    onPeerLost: @escaping (String) -> Void
  ) {
    self.localDeviceId = localDeviceId
    self.onPeerDiscovered = onPeerDiscovered
    self.onPeerLost = onPeerLost
    super.init()
    browser.delegate = self
  }

  func start() {
    DispatchQueue.main.async {
      self.browser.stop()
      self.browser.searchForServices(ofType: "_stillalive._tcp.", inDomain: "local.")
    }
  }

  func refresh() {
    start()
  }

  func stop() {
    DispatchQueue.main.async {
      self.browser.stop()
      for service in self.resolving {
        service.stop()
      }
      self.resolving.removeAll()
      self.serviceDeviceIds.removeAll()
    }
  }

  func netServiceBrowser(_ browser: NetServiceBrowser, didFind service: NetService, moreComing: Bool) {
    service.delegate = self
    resolving.append(service)
    service.resolve(withTimeout: 8)
  }

  func netServiceBrowser(_ browser: NetServiceBrowser, didRemove service: NetService, moreComing: Bool) {
    if let deviceId = serviceDeviceIds.removeValue(forKey: service) {
      onPeerLost(deviceId)
    }
    resolving.removeAll { $0 === service }
  }

  func netServiceDidResolveAddress(_ sender: NetService) {
    guard let txtData = sender.txtRecordData() else { return }
    let txtDict = NetService.dictionary(fromTXTRecord: txtData)
    func str(_ key: String) -> String? {
      guard let data = txtDict[key] else { return nil }
      return String(data: data, encoding: .utf8)
    }
    guard let deviceId = str("id"), !deviceId.isEmpty, deviceId != localDeviceId else { return }
    guard let host = extractIPv4(from: sender.addresses), sender.port > 0 else { return }

    serviceDeviceIds[sender] = deviceId
    let pfRaw = str("pf") ?? "unknown"
    let platform = ["ios", "android", "macos", "windows", "linux"].contains(pfRaw) ? pfRaw : "unknown"
    onPeerDiscovered([
      "deviceId": deviceId,
      "deviceName": str("name") ?? sender.name,
      "platform": platform,
      "appVersion": str("av") ?? "",
      "host": host,
      "port": sender.port,
      "lastSeenAt": ISO8601DateFormatter().string(from: Date()),
    ])
  }

  private func extractIPv4(from addresses: [Data]?) -> String? {
    guard let addresses else { return nil }
    for address in addresses {
      var addr = sockaddr_storage()
      address.withUnsafeBytes { raw in
        guard let base = raw.baseAddress else { return }
        memcpy(&addr, base, min(MemoryLayout<sockaddr_storage>.size, address.count))
      }
      if Int32(addr.ss_family) == AF_INET {
        var sin = sockaddr_in()
        memcpy(&sin, &addr, MemoryLayout<sockaddr_in>.size)
        var buffer = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
        if inet_ntop(AF_INET, &sin.sin_addr, &buffer, socklen_t(INET_ADDRSTRLEN)) != nil {
          return String(cString: buffer)
        }
      }
    }
    return nil
  }

  static func localIPv4Addresses() -> [String] {
    var results: [String] = []
    var ifaddr: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&ifaddr) == 0, let first = ifaddr else { return results }
    defer { freeifaddrs(ifaddr) }

    var ptr: UnsafeMutablePointer<ifaddrs>? = first
    while let interface = ptr {
      let flags = Int32(interface.pointee.ifa_flags)
      let isUp = (flags & IFF_UP) != 0
      let isLoopback = (flags & IFF_LOOPBACK) != 0
      if isUp && !isLoopback, let addr = interface.pointee.ifa_addr, addr.pointee.sa_family == UInt8(AF_INET) {
        var hostname = [CChar](repeating: 0, count: Int(NI_MAXHOST))
        if getnameinfo(addr, socklen_t(addr.pointee.sa_len), &hostname, socklen_t(hostname.count), nil, 0, NI_NUMERICHOST) == 0 {
          let ip = String(cString: hostname)
          if !ip.hasPrefix("169.254.") && !results.contains(ip) {
            results.append(ip)
          }
        }
      }
      ptr = interface.pointee.ifa_next
    }
    return results
  }
}
