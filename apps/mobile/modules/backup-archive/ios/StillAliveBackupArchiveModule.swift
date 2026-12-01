import CryptoKit
import ExpoModulesCore
import Foundation
import UIKit

private let chunkBytes = 256 * 1024
private let progressIntervalMs = 150
private let zip64LimitBytes: Int64 = 4 * 1024 * 1024 * 1024
private let manifestPath = "manifest.json"
private let zipFlags: UInt16 = 0x0808

/**
 * 流式备份打包器。条目清单与 manifest 结构由 JS 决定，这里只负责写 ZIP：
 * 数据条目一次性压缩，媒体条目直接存储并分块拷贝，CRC32 与 SHA-256 都在原生计算。
 */
public final class StillAliveBackupArchiveModule: Module {
  private let cancellation = ArchiveCancellationFlag()
  private var backgroundTask: UIBackgroundTaskIdentifier = .invalid

  public func definition() -> ModuleDefinition {
    Name("StillAliveBackupArchive")
    Events("onArchiveProgress")

    AsyncFunction("writeArchiveAsync") { (options: [String: Any]) throws -> [String: Any] in
      try Self.writeArchive(options: options, cancellation: self.cancellation) { progress in
        self.sendEvent("onArchiveProgress", progress)
      }
    }

    AsyncFunction("cancelArchiveAsync") {
      self.cancellation.cancel()
    }

    AsyncFunction("beginExportSessionAsync") {
      self.beginKeepAlive()
    }

    AsyncFunction("endExportSessionAsync") {
      self.endKeepAlive()
    }
  }

  private func beginKeepAlive() {
    let work = { [weak self] in
      guard let self else { return }
      UIApplication.shared.isIdleTimerDisabled = true
      guard self.backgroundTask == .invalid else { return }
      self.backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "still-alive-backup-export") { [weak self] in
        self?.endKeepAlive()
      }
    }
    if Thread.isMainThread {
      work()
    } else {
      DispatchQueue.main.async(execute: work)
    }
  }

  private func endKeepAlive() {
    let work = { [weak self] in
      UIApplication.shared.isIdleTimerDisabled = false
      guard let self, self.backgroundTask != .invalid else { return }
      UIApplication.shared.endBackgroundTask(self.backgroundTask)
      self.backgroundTask = .invalid
    }
    if Thread.isMainThread {
      work()
    } else {
      DispatchQueue.main.async(execute: work)
    }
  }

  private struct Entry {
    let path: String
    let nameBytes: Data
    let source: URL?
    let bytes: Data?
    let deflate: Bool
    var crc: UInt32 = 0
    var size: Int64 = 0
    var compressedSize: Int64 = 0
    var offset: Int64 = 0
    var checksum = ""
  }

  private static func writeArchive(options: [String: Any], cancellation: ArchiveCancellationFlag, emit: ([String: Any?]) -> Void) throws -> [String: Any] {
    cancellation.reset()
    guard let outputUri = options["outputUri"] as? String, let schemaVersion = intOption(options, "schemaVersion"),
      let exportedAt = options["exportedAt"] as? String, let appVersion = options["appVersion"] as? String,
      let rawEntries = options["entries"] as? [Any]
    else { throw BackupArchiveException("备份参数不完整") }
    let outputURL = fileURL(outputUri)

    var entries = try rawEntries.map { raw -> Entry in
      guard let raw = raw as? [String: Any], let path = raw["path"] as? String else { throw BackupArchiveException("备份条目缺少路径") }
      try validatePath(path)
      let nameBytes = Data(path.utf8)
      if let sourceUri = raw["sourceUri"] as? String {
        let source = fileURL(sourceUri)
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: source.path, isDirectory: &isDirectory), !isDirectory.boolValue else {
          throw BackupArchiveException("源文件不存在：\(path)")
        }
        return Entry(path: path, nameBytes: nameBytes, source: source, bytes: nil, deflate: false)
      }
      if let base64 = raw["base64"] as? String, let data = Data(base64Encoded: base64) {
        return Entry(path: path, nameBytes: nameBytes, source: nil, bytes: data, deflate: raw["compress"] as? Bool ?? false)
      }
      throw BackupArchiveException("备份条目缺少内容：\(path)")
    }

    var totalBytes: Int64 = 0
    for entry in entries {
      if let bytes = entry.bytes {
        totalBytes += Int64(bytes.count)
      } else if let source = entry.source {
        totalBytes += try fileSize(source)
      }
    }
    guard totalBytes <= zip64LimitBytes else { throw BackupArchiveException("导出内容超过 4 GB，当前备份格式无法打包") }

    let manager = FileManager.default
    if !manager.fileExists(atPath: outputURL.path) {
      manager.createFile(atPath: outputURL.path, contents: nil)
    }
    let handle = try FileHandle(forWritingTo: outputURL)
    try handle.truncate(atOffset: 0)
    var written: Int64 = 0
    var doneBytes: Int64 = 0
    var filesDone = 0
    var lastEmitAt: TimeInterval = 0

    func writeBytes(_ data: Data) throws {
      try handle.write(contentsOf: data)
      written += Int64(data.count)
    }

    func report(force: Bool = false) {
      let now = Date().timeIntervalSince1970
      if !force && now - lastEmitAt < Double(progressIntervalMs) / 1000 { return }
      lastEmitAt = now
      emit(["bytesDone": doneBytes, "bytesTotal": totalBytes, "filesDone": filesDone, "filesTotal": entries.count])
    }

    func writeDeflated(_ data: Data) throws -> Int64 {
      let compressed = try (data as NSData).compressed(using: .zlib) as Data
      try writeBytes(compressed)
      return Int64(compressed.count)
    }

    do {
      report(force: true)
      for index in entries.indices {
        if cancellation.isCancelled { throw BackupArchiveException("导出已取消") }
        entries[index].offset = written
        let method: UInt16 = entries[index].deflate ? 8 : 0
        try writeBytes(localHeader(name: entries[index].nameBytes, method: method))
        var crc: UInt32 = 0xFFFFFFFF
        var hasher = SHA256()
        if let bytes = entries[index].bytes {
          crc = crc32(crc, bytes)
          hasher.update(data: bytes)
          entries[index].size = Int64(bytes.count)
          if entries[index].deflate {
            entries[index].compressedSize = try writeDeflated(bytes)
          } else {
            try writeBytes(bytes)
            entries[index].compressedSize = entries[index].size
          }
          doneBytes += entries[index].size
          report()
        } else if let source = entries[index].source {
          let input = try FileHandle(forReadingFrom: source)
          defer { try? input.close() }
          while let chunk = try input.read(upToCount: chunkBytes), !chunk.isEmpty {
            crc = crc32(crc, chunk)
            hasher.update(data: chunk)
            entries[index].size += Int64(chunk.count)
            try writeBytes(chunk)
            entries[index].compressedSize += Int64(chunk.count)
            doneBytes += Int64(chunk.count)
            report()
            if cancellation.isCancelled { throw BackupArchiveException("导出已取消") }
          }
        }
        entries[index].crc = crc ^ 0xFFFFFFFF
        entries[index].checksum = hasher.finalize().map { String(format: "%02x", $0) }.joined()
        try writeBytes(dataDescriptor(crc: entries[index].crc, compressedSize: entries[index].compressedSize, size: entries[index].size))
        filesDone += 1
        report()
      }

      let manifestData = Data(buildManifest(schemaVersion: schemaVersion, exportedAt: exportedAt, appVersion: appVersion, entries: entries).utf8)
      var manifestEntry = Entry(path: manifestPath, nameBytes: Data(manifestPath.utf8), source: nil, bytes: manifestData, deflate: true)
      manifestEntry.offset = written
      try writeBytes(localHeader(name: manifestEntry.nameBytes, method: 8))
      manifestEntry.size = Int64(manifestData.count)
      manifestEntry.compressedSize = try writeDeflated(manifestData)
      manifestEntry.crc = crc32(0xFFFFFFFF, manifestData) ^ 0xFFFFFFFF
      manifestEntry.checksum = SHA256.hash(data: manifestData).map { String(format: "%02x", $0) }.joined()
      try writeBytes(dataDescriptor(crc: manifestEntry.crc, compressedSize: manifestEntry.compressedSize, size: manifestEntry.size))

      let centralStart = written
      for entry in entries { try writeBytes(centralDirectoryEntry(entry)) }
      try writeBytes(centralDirectoryEntry(manifestEntry))
      try writeBytes(endOfCentralDirectory(count: entries.count + 1, centralSize: written - centralStart, centralStart: centralStart))
      try handle.close()
    } catch {
      try? handle.close()
      try? manager.removeItem(at: outputURL)
      throw error
    }

    return [
      "size": written,
      "files": entries.map { ["path": $0.path, "checksum": $0.checksum] },
    ]
  }

  private static func intOption(_ options: [String: Any], _ key: String) -> Int? {
    if let value = options[key] as? Int { return value }
    if let value = options[key] as? NSNumber { return value.intValue }
    return nil
  }

  private static func fileSize(_ url: URL) throws -> Int64 {
    let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
    return (attributes[.size] as? NSNumber)?.int64Value ?? 0
  }

  private static func buildManifest(schemaVersion: Int, exportedAt: String, appVersion: String, entries: [Entry]) -> String {
    let files = entries.map { "{\"path\":\"\(escapeJson($0.path))\",\"checksum\":\"\($0.checksum)\"}" }.joined(separator: ",")
    return "{\"schemaVersion\":\(schemaVersion),\"exportedAt\":\"\(escapeJson(exportedAt))\",\"appVersion\":\"\(escapeJson(appVersion))\",\"files\":[\(files)]}"
  }

  private static func escapeJson(_ value: String) -> String {
    var result = ""
    result.reserveCapacity(value.count + 8)
    for character in value.unicodeScalars {
      switch character {
      case "\"": result += "\\\""
      case "\\": result += "\\\\"
      case "\n": result += "\\n"
      case "\r": result += "\\r"
      case "\t": result += "\\t"
      default:
        if character.value < 0x20 {
          result += String(format: "\\u%04x", character.value)
        } else {
          result.append(contentsOf: String(character))
        }
      }
    }
    return result
  }

  private static func validatePath(_ path: String) throws {
    guard !path.isEmpty, !path.hasPrefix("/"), !path.contains("\\") else {
      throw BackupArchiveException("备份条目路径无效：\(path)")
    }
    for segment in path.split(separator: "/", omittingEmptySubsequences: false) {
      if segment.isEmpty || segment == "." || segment == ".." {
        throw BackupArchiveException("备份条目路径无效：\(path)")
      }
    }
  }

  private static func fileURL(_ value: String) -> URL {
    if value.hasPrefix("file://"), let url = URL(string: value) { return url }
    return URL(fileURLWithPath: value)
  }

  private static let crcTable: [UInt32] = (0..<256).map { index in
    var value = UInt32(index)
    for _ in 0..<8 {
      value = (value & 1) != 0 ? (0xEDB88320 ^ (value >> 1)) : (value >> 1)
    }
    return value
  }

  private static func crc32(_ state: UInt32, _ data: Data) -> UInt32 {
    data.withUnsafeBytes { raw -> UInt32 in
      var current = state
      for byte in raw {
        current = crcTable[Int((current ^ UInt32(byte)) & 0xFF)] ^ (current >> 8)
      }
      return current
    }
  }

  private static func u16(_ value: UInt16) -> Data {
    withUnsafeBytes(of: value.littleEndian) { Data($0) }
  }

  private static func u32(_ value: UInt32) -> Data {
    withUnsafeBytes(of: value.littleEndian) { Data($0) }
  }

  private static func localHeader(name: Data, method: UInt16) -> Data {
    var header = Data(capacity: 30 + name.count)
    header.append(u32(0x04034b50))
    header.append(u16(20))
    header.append(u16(zipFlags))
    header.append(u16(method))
    header.append(u16(0))
    header.append(u16(0x21))
    header.append(u32(0))
    header.append(u32(0))
    header.append(u32(0))
    header.append(u16(UInt16(name.count)))
    header.append(u16(0))
    header.append(name)
    return header
  }

  private static func dataDescriptor(crc: UInt32, compressedSize: Int64, size: Int64) -> Data {
    var descriptor = Data(capacity: 16)
    descriptor.append(u32(0x08074b50))
    descriptor.append(u32(crc))
    descriptor.append(u32(UInt32(truncatingIfNeeded: compressedSize)))
    descriptor.append(u32(UInt32(truncatingIfNeeded: size)))
    return descriptor
  }

  private static func centralDirectoryEntry(_ entry: Entry) -> Data {
    var header = Data(capacity: 46 + entry.nameBytes.count)
    header.append(u32(0x02014b50))
    header.append(u16(20))
    header.append(u16(20))
    header.append(u16(zipFlags))
    header.append(u16(entry.deflate ? 8 : 0))
    header.append(u16(0))
    header.append(u16(0x21))
    header.append(u32(entry.crc))
    header.append(u32(UInt32(truncatingIfNeeded: entry.compressedSize)))
    header.append(u32(UInt32(truncatingIfNeeded: entry.size)))
    header.append(u16(UInt16(entry.nameBytes.count)))
    header.append(u16(0))
    header.append(u16(0))
    header.append(u16(0))
    header.append(u16(0))
    header.append(u32(0))
    header.append(u32(UInt32(truncatingIfNeeded: entry.offset)))
    header.append(entry.nameBytes)
    return header
  }

  private static func endOfCentralDirectory(count: Int, centralSize: Int64, centralStart: Int64) -> Data {
    var end = Data(capacity: 22)
    end.append(u32(0x06054b50))
    end.append(u16(0))
    end.append(u16(0))
    end.append(u16(UInt16(count)))
    end.append(u16(UInt16(count)))
    end.append(u32(UInt32(truncatingIfNeeded: centralSize)))
    end.append(u32(UInt32(truncatingIfNeeded: centralStart)))
    end.append(u16(0))
    return end
  }
}

private final class ArchiveCancellationFlag {
  private let lock = NSLock()
  private var value = false

  func reset() {
    lock.lock()
    value = false
    lock.unlock()
  }

  func cancel() {
    lock.lock()
    value = true
    lock.unlock()
  }

  var isCancelled: Bool {
    lock.lock()
    defer { lock.unlock() }
    return value
  }
}

private final class BackupArchiveException: Exception {
  private let detail: String

  init(_ detail: String) {
    self.detail = detail
    super.init()
  }

  override var reason: String { detail }
}
