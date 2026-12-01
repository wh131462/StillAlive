package com.eternalheart.stillalive.backuparchive

import android.util.Base64
import android.view.WindowManager
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.OutputStream
import java.net.URI
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import java.util.zip.CRC32
import java.util.zip.Deflater

private const val PROGRESS_EVENT = "onArchiveProgress"
private const val CHUNK_BYTES = 256 * 1024
private const val PROGRESS_INTERVAL_MS = 150L
private const val ZIP64_LIMIT_BYTES = 4L * 1024 * 1024 * 1024
private const val MANIFEST_PATH = "manifest.json"
private const val FLAGS = 0x0808

/**
 * 流式备份打包器。条目清单与 manifest 结构由 JS 决定，这里只负责写 ZIP：
 * 数据条目一次性压缩，媒体条目直接存储并分块拷贝，CRC32 与 SHA-256 都在原生计算。
 */
class StillAliveBackupArchiveModule : Module() {
  @Volatile
  private var cancelled = false

  override fun definition() = ModuleDefinition {
    Name("StillAliveBackupArchive")
    Events(PROGRESS_EVENT)

    AsyncFunction("writeArchiveAsync") { options: Map<String, Any?> ->
      writeArchive(options) { progress -> sendEvent(PROGRESS_EVENT, progress) }
    }

    AsyncFunction("cancelArchiveAsync") {
      cancelled = true
    }

    AsyncFunction("beginExportSessionAsync") {
      appContext.currentActivity?.window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      BackupArchiveKeepAliveService.start(requireContext())
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("endExportSessionAsync") {
      appContext.currentActivity?.window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      BackupArchiveKeepAliveService.stop(requireContext())
    }.runOnQueue(Queues.MAIN)
  }

  private fun requireContext() = appContext.reactContext ?: throw IllegalStateException("应用上下文不可用")

  private class ArchiveEntry(
    val path: String,
    val nameBytes: ByteArray,
    val source: File?,
    val bytes: ByteArray?,
    val deflate: Boolean,
  ) {
    var crc = 0L
    var size = 0L
    var compressedSize = 0L
    var offset = 0L
    var checksum = ""
  }

  private fun writeArchive(options: Map<String, Any?>, emit: (Map<String, Any?>) -> Unit): Map<String, Any?> {
    cancelled = false
    val outputFile = File(filesystemPath(stringOption(options, "outputUri")))
    val schemaVersion = intOption(options, "schemaVersion")
    val exportedAt = stringOption(options, "exportedAt")
    val appVersion = stringOption(options, "appVersion")
    val rawEntries = options["entries"] as? List<*> ?: throw IllegalArgumentException("缺少备份条目")

    val entries = rawEntries.mapIndexed { index, raw ->
      val map = raw as? Map<*, *> ?: throw IllegalArgumentException("备份条目格式无效：$index")
      val path = map["path"] as? String ?: throw IllegalArgumentException("备份条目缺少路径")
      validatePath(path)
      val nameBytes = path.toByteArray(Charsets.UTF_8)
      val sourceUri = map["sourceUri"] as? String
      val base64 = map["base64"] as? String
      when {
        sourceUri != null -> {
          val source = File(filesystemPath(sourceUri))
          require(source.isFile) { "源文件不存在：$path" }
          ArchiveEntry(path, nameBytes, source, null, false)
        }
        base64 != null -> ArchiveEntry(path, nameBytes, null, Base64.decode(base64, Base64.DEFAULT), map["compress"] as? Boolean ?: false)
        else -> throw IllegalArgumentException("备份条目缺少内容：$path")
      }
    }

    val totalBytes = entries.sumOf { it.bytes?.size?.toLong() ?: it.source!!.length() }
    require(totalBytes <= ZIP64_LIMIT_BYTES) { "导出内容超过 4 GB，当前备份格式无法打包" }

    var doneBytes = 0L
    var filesDone = 0
    var lastEmitAt = 0L
    fun report(force: Boolean = false) {
      val now = System.currentTimeMillis()
      if (!force && now - lastEmitAt < PROGRESS_INTERVAL_MS) return
      lastEmitAt = now
      emit(mapOf("bytesDone" to doneBytes, "bytesTotal" to totalBytes, "filesDone" to filesDone, "filesTotal" to entries.size))
    }

    val output = CountingOutputStream(BufferedOutputStream(FileOutputStream(outputFile), CHUNK_BYTES))
    try {
      report(true)
      for (entry in entries) {
        if (cancelled) throw IllegalStateException("导出已取消")
        entry.offset = output.count
        writeLocalHeader(output, entry.nameBytes, if (entry.deflate) 8 else 0)
        val crc = CRC32()
        val digest = MessageDigest.getInstance("SHA-256")
        val bytes = entry.bytes
        if (bytes != null) {
          crc.update(bytes)
          digest.update(bytes)
          entry.size = bytes.size.toLong()
          if (entry.deflate) {
            entry.compressedSize = writeDeflated(output, bytes)
          } else {
            output.write(bytes)
            entry.compressedSize = entry.size
          }
          doneBytes += entry.size
        } else {
          readSource(entry, crc, digest, output) { delta ->
            doneBytes += delta
            report()
            if (cancelled) throw IllegalStateException("导出已取消")
          }
        }
        entry.crc = crc.value
        entry.checksum = digest.digest().toHex()
        writeDataDescriptor(output, entry.crc, entry.compressedSize, entry.size)
        filesDone += 1
        report()
      }

      val manifestBytes = buildManifest(schemaVersion, exportedAt, appVersion, entries).toByteArray(Charsets.UTF_8)
      val manifestName = MANIFEST_PATH.toByteArray(Charsets.UTF_8)
      val manifestEntry = ArchiveEntry(MANIFEST_PATH, manifestName, null, manifestBytes, true)
      manifestEntry.offset = output.count
      writeLocalHeader(output, manifestName, 8)
      manifestEntry.size = manifestBytes.size.toLong()
      manifestEntry.compressedSize = writeDeflated(output, manifestBytes)
      manifestEntry.crc = CRC32().apply { update(manifestBytes) }.value
      manifestEntry.checksum = MessageDigest.getInstance("SHA-256").digest(manifestBytes).toHex()
      writeDataDescriptor(output, manifestEntry.crc, manifestEntry.compressedSize, manifestEntry.size)

      val centralStart = output.count
      for (entry in entries) writeCentralDirectoryEntry(output, entry)
      writeCentralDirectoryEntry(output, manifestEntry)
      val centralSize = output.count - centralStart
      writeEndOfCentralDirectory(output, entries.size + 1, centralSize, centralStart)
      output.flush()
    } catch (cause: Throwable) {
      runCatching { output.close() }
      outputFile.delete()
      throw cause
    } finally {
      runCatching { output.close() }
    }

    return mapOf(
      "size" to outputFile.length(),
      "files" to entries.map { mapOf("path" to it.path, "checksum" to it.checksum) },
    )
  }

  private fun readSource(entry: ArchiveEntry, crc: CRC32, digest: MessageDigest, output: OutputStream, onChunk: (Long) -> Unit) {
    val buffer = ByteArray(CHUNK_BYTES)
    val deflater = if (entry.deflate) Deflater(6, true) else null
    try {
      FileInputStream(entry.source!!).use { input ->
        while (true) {
          val read = input.read(buffer)
          if (read < 0) break
          crc.update(buffer, 0, read)
          digest.update(buffer, 0, read)
          entry.size += read
          if (deflater != null) {
            entry.compressedSize += deflateChunk(deflater, output, buffer, read, false)
          } else {
            output.write(buffer, 0, read)
            entry.compressedSize += read
          }
          onChunk(read.toLong())
        }
        if (deflater != null) entry.compressedSize += deflateChunk(deflater, output, buffer, 0, true)
      }
    } finally {
      deflater?.end()
    }
  }

  private fun writeDeflated(output: OutputStream, bytes: ByteArray): Long {
    val deflater = Deflater(6, true)
    try {
      deflater.setInput(bytes)
      deflater.finish()
      val buffer = ByteArray(CHUNK_BYTES)
      var written = 0L
      while (!deflater.finished()) {
        val count = deflater.deflate(buffer)
        if (count <= 0) break
        output.write(buffer, 0, count)
        written += count
      }
      return written
    } finally {
      deflater.end()
    }
  }

  private fun deflateChunk(deflater: Deflater, output: OutputStream, input: ByteArray, length: Int, finish: Boolean): Long {
    if (length > 0) deflater.setInput(input, 0, length)
    if (finish) deflater.finish()
    val buffer = ByteArray(64 * 1024)
    var written = 0L
    while (true) {
      val count = deflater.deflate(buffer)
      if (count > 0) {
        output.write(buffer, 0, count)
        written += count
      }
      if (finish) {
        if (deflater.finished()) break
      } else if (deflater.needsInput()) {
        break
      }
      if (count == 0) break
    }
    return written
  }

  private fun writeLocalHeader(output: OutputStream, nameBytes: ByteArray, method: Int) {
    val header = ByteBuffer.allocate(30).order(ByteOrder.LITTLE_ENDIAN)
    header.putInt(0x04034b50)
    header.putShort(20.toShort())
    header.putShort(FLAGS.toShort())
    header.putShort(method.toShort())
    header.putShort(0.toShort())
    header.putShort(0x21.toShort())
    header.putInt(0)
    header.putInt(0)
    header.putInt(0)
    header.putShort(nameBytes.size.toShort())
    header.putShort(0.toShort())
    output.write(header.array())
    output.write(nameBytes)
  }

  private fun writeDataDescriptor(output: OutputStream, crc: Long, compressedSize: Long, size: Long) {
    val descriptor = ByteBuffer.allocate(16).order(ByteOrder.LITTLE_ENDIAN)
    descriptor.putInt(0x08074b50)
    descriptor.putInt(crc.toInt())
    descriptor.putInt(compressedSize.toInt())
    descriptor.putInt(size.toInt())
    output.write(descriptor.array())
  }

  private fun writeCentralDirectoryEntry(output: OutputStream, entry: ArchiveEntry) {
    val header = ByteBuffer.allocate(46).order(ByteOrder.LITTLE_ENDIAN)
    header.putInt(0x02014b50)
    header.putShort(20.toShort())
    header.putShort(20.toShort())
    header.putShort(FLAGS.toShort())
    header.putShort((if (entry.deflate) 8 else 0).toShort())
    header.putShort(0.toShort())
    header.putShort(0x21.toShort())
    header.putInt(entry.crc.toInt())
    header.putInt(entry.compressedSize.toInt())
    header.putInt(entry.size.toInt())
    header.putShort(entry.nameBytes.size.toShort())
    header.putShort(0.toShort())
    header.putShort(0.toShort())
    header.putShort(0.toShort())
    header.putShort(0.toShort())
    header.putInt(0)
    header.putInt(entry.offset.toInt())
    output.write(header.array())
    output.write(entry.nameBytes)
  }

  private fun writeEndOfCentralDirectory(output: OutputStream, count: Int, centralSize: Long, centralStart: Long) {
    val end = ByteBuffer.allocate(22).order(ByteOrder.LITTLE_ENDIAN)
    end.putInt(0x06054b50)
    end.putShort(0.toShort())
    end.putShort(0.toShort())
    end.putShort(count.toShort())
    end.putShort(count.toShort())
    end.putInt(centralSize.toInt())
    end.putInt(centralStart.toInt())
    end.putShort(0.toShort())
    output.write(end.array())
  }

  private fun buildManifest(schemaVersion: Int, exportedAt: String, appVersion: String, entries: List<ArchiveEntry>): String {
    val files = entries.joinToString(",") { "{\"path\":\"${escapeJson(it.path)}\",\"checksum\":\"${it.checksum}\"}" }
    return "{\"schemaVersion\":$schemaVersion,\"exportedAt\":\"${escapeJson(exportedAt)}\",\"appVersion\":\"${escapeJson(appVersion)}\",\"files\":[$files]}"
  }

  private fun escapeJson(value: String): String {
    val builder = StringBuilder(value.length + 8)
    for (char in value) {
      when (char) {
        '"' -> builder.append("\\\"")
        '\\' -> builder.append("\\\\")
        '\n' -> builder.append("\\n")
        '\r' -> builder.append("\\r")
        '\t' -> builder.append("\\t")
        else -> if (char < ' ') builder.append("\\u").append(char.code.toString(16).padStart(4, '0')) else builder.append(char)
      }
    }
    return builder.toString()
  }

  private fun ByteArray.toHex(): String {
    val builder = StringBuilder(size * 2)
    for (byte in this) builder.append(HEX[(byte.toInt() ushr 4) and 0xF]).append(HEX[byte.toInt() and 0xF])
    return builder.toString()
  }

  private fun validatePath(path: String) {
    require(
      path.isNotEmpty() && !path.startsWith("/") && !path.contains('\\') &&
        path.split('/').none { it.isEmpty() || it == "." || it == ".." },
    ) { "备份条目路径无效：$path" }
  }

  private fun stringOption(options: Map<String, Any?>, key: String): String = options[key] as? String ?: throw IllegalArgumentException("缺少参数：$key")

  private fun intOption(options: Map<String, Any?>, key: String): Int = (options[key] as? Number)?.toInt() ?: throw IllegalArgumentException("缺少参数：$key")

  private fun filesystemPath(value: String): String = if (value.startsWith("file:")) URI(value).path else value

  private class CountingOutputStream(private val delegate: OutputStream) : OutputStream() {
    var count = 0L
      private set

    override fun write(byte: Int) {
      delegate.write(byte)
      count += 1
    }

    override fun write(bytes: ByteArray, offset: Int, length: Int) {
      delegate.write(bytes, offset, length)
      count += length
    }

    override fun flush() = delegate.flush()

    override fun close() = delegate.close()
  }

  private companion object {
    // 小写十六进制字符查表，避免逐字节格式化。
    val HEX = "0123456789abcdef".toCharArray()
  }
}
