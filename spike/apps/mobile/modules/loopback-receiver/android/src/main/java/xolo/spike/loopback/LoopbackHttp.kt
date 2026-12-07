package xolo.spike.loopback

import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.ServerSocket

/** Plain-JVM part of the receiver: accept one request, answer it with [page], return its target. */
internal object LoopbackHttp {
  private const val MAX_HEAD = 16 * 1024
  private val END = byteArrayOf('\r'.code.toByte(), '\n'.code.toByte(), '\r'.code.toByte(), '\n'.code.toByte())

  fun acceptOne(server: ServerSocket, timeoutMs: Int, page: ByteArray): String {
    server.soTimeout = timeoutMs.coerceAtLeast(1)
    server.accept().use { client ->
      client.soTimeout = 5_000
      val head = readHead(client.getInputStream())
      val target = head.substringBefore("\r\n").split(' ').getOrNull(1).orEmpty()
      val out = client.getOutputStream()
      out.write(
        ("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: ${page.size}\r\n" +
          "Cache-Control: no-store\r\nConnection: close\r\n\r\n").toByteArray(Charsets.US_ASCII)
      )
      out.write(page)
      out.flush()
      return target
    }
  }

  private fun readHead(input: InputStream): String {
    val buf = ByteArrayOutputStream()
    var matched = 0
    while (buf.size() < MAX_HEAD && matched < END.size) {
      val b = input.read()
      if (b < 0) break
      buf.write(b)
      matched = when {
        b.toByte() == END[matched] -> matched + 1
        b.toByte() == END[0] -> 1
        else -> 0
      }
    }
    return buf.toString(Charsets.US_ASCII.name())
  }
}
