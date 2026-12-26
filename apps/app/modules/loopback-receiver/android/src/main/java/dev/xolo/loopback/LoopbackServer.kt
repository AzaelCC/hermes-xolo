package dev.xolo.loopback

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketTimeoutException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

class LoopbackException(message: String) : Exception(message)

/**
 * The plain-JVM part of the receiver, free of Android and Expo so it runs in JVM unit tests.
 * Design 0001 §4.3: binds 127.0.0.1 only, on port 0; reads at most [maxRequestBytes] of each
 * request; closes a connection idle for [idleTimeoutMs]; answers every request with the page; and
 * keeps accepting until [stop]. The target of each GET request is queued for [next].
 */
class LoopbackServer(
  private val idleTimeoutMs: Int = IDLE_TIMEOUT_MS,
  private val maxRequestBytes: Int = MAX_REQUEST_BYTES,
  private val maxConnections: Int = MAX_CONNECTIONS
) {
  private class Session(val listener: ServerSocket, val page: ByteArray) {
    /** Request targets, then [STOPPED] once the session ends. */
    val targets = LinkedBlockingQueue<Any>()
    val connections: MutableSet<Socket> = ConcurrentHashMap.newKeySet()
    @Volatile var closed = false
    @Volatile var acceptThread: Thread? = null

    fun close() {
      closed = true
      try { listener.close() } catch (_: IOException) {}
      // ServerSocket.close() returns before a thread blocked in accept() has released the
      // listening socket, so the port can still accept connections for a moment. Wait for
      // the accept loop to end so stop() and start() leave no earlier listener behind.
      val acceptor = acceptThread
      if (acceptor != null && acceptor !== Thread.currentThread()) {
        var interrupted = false
        while (acceptor.isAlive) {
          try { acceptor.join() } catch (_: InterruptedException) { interrupted = true }
        }
        if (interrupted) Thread.currentThread().interrupt()
      }
      for (connection in connections) try { connection.close() } catch (_: IOException) {}
      targets.clear()
      targets.offer(STOPPED)
    }
  }

  @Volatile private var session: Session? = null

  /** Starts a new session, ending any earlier one, and returns its port. */
  @Synchronized
  fun start(page: String): Int {
    // Bind before ending the old session: the new session gets its own port instead of the
    // one the old listener just freed, and a failed bind leaves the old session running.
    // Loopback only: no other interface can reach the receiver.
    val listener = ServerSocket(0, BACKLOG, InetAddress.getByAddress(byteArrayOf(127, 0, 0, 1)))
    stop()
    val current = Session(listener, page.toByteArray(Charsets.UTF_8))
    val acceptor = Thread({ acceptLoop(current) }, "loopback-accept").apply { isDaemon = true }
    current.acceptThread = acceptor
    session = current
    acceptor.start()
    return listener.localPort
  }

  /** The target of the next GET request; throws once [timeoutMs] passes or the session ends. */
  fun next(timeoutMs: Long): String {
    val current = session ?: throw LoopbackException("loopback receiver not started")
    val item = current.targets.poll(timeoutMs.coerceAtLeast(1), TimeUnit.MILLISECONDS)
      ?: throw LoopbackException("loopback receiver timed out")
    if (item === STOPPED) {
      // Leave the marker for any other caller still waiting on this session.
      current.targets.offer(STOPPED)
      throw LoopbackException("loopback receiver stopped")
    }
    return item as String
  }

  /** The address the current session listens on, for tests. */
  internal fun boundAddress(): InetAddress? = session?.listener?.inetAddress

  @Synchronized
  fun stop() {
    session?.close()
    session = null
  }

  private fun acceptLoop(current: Session) {
    while (!current.closed) {
      val connection = try {
        current.listener.accept()
      } catch (_: IOException) {
        break // stop() closed the listener.
      }
      // Other apps on the device can reach 127.0.0.1 too: bound the threads they can hold.
      if (current.connections.size >= maxConnections) {
        try { connection.close() } catch (_: IOException) {}
        continue
      }
      current.connections.add(connection)
      if (current.closed) {
        try { connection.close() } catch (_: IOException) {}
        current.connections.remove(connection)
        break
      }
      thread(name = "loopback-connection", isDaemon = true) {
        try {
          serve(current, connection)
        } catch (_: IOException) {
          // A broken or idle connection is dropped; the session goes on.
        } finally {
          try { connection.close() } catch (_: IOException) {}
          current.connections.remove(connection)
        }
      }
    }
  }

  private fun serve(current: Session, connection: Socket) {
    connection.soTimeout = idleTimeoutMs
    val head = try {
      readHead(connection)
    } catch (_: SocketTimeoutException) {
      return // Idle: close without an answer.
    }
    if (head.isEmpty()) return // Closed before sending anything.
    val out = connection.getOutputStream()
    out.write(responseHead(current.page.size))
    out.write(current.page)
    out.flush()
    connection.shutdownOutput()
    requestTarget(head)?.let { if (!current.closed) current.targets.offer(it) }
    // Bytes past the limit are ignored. Read off a little of what the client is still sending, so
    // closing with unread data does not reset the connection before the client reads the page.
    discard(connection)
  }

  /** Reads up to the blank line that ends the head, at most [maxRequestBytes], or to EOF. */
  private fun readHead(connection: Socket): ByteArray {
    val input = connection.getInputStream()
    val head = ByteArrayOutputStream()
    val buffer = ByteArray(1024)
    while (head.size() < maxRequestBytes) {
      val count = input.read(buffer, 0, minOf(buffer.size, maxRequestBytes - head.size()))
      if (count < 0) break
      head.write(buffer, 0, count)
      if (endsHead(head.toByteArray())) break
    }
    return head.toByteArray()
  }

  private fun discard(connection: Socket) {
    val input = connection.getInputStream()
    val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(LINGER_MS)
    val buffer = ByteArray(1024)
    var left = LINGER_BYTES
    try {
      while (left > 0) {
        val remaining = TimeUnit.NANOSECONDS.toMillis(deadline - System.nanoTime())
        if (remaining <= 0) break
        connection.soTimeout = remaining.toInt()
        val count = input.read(buffer)
        if (count < 0) break
        left -= count
      }
    } catch (_: SocketTimeoutException) {
      // The client did not close in time; close anyway.
    }
  }

  internal companion object {
    const val IDLE_TIMEOUT_MS = 10_000
    const val MAX_REQUEST_BYTES = 8 * 1024
    const val MAX_CONNECTIONS = 32
    private const val BACKLOG = 16
    private const val LINGER_MS = 1_000L
    private const val LINGER_BYTES = 64 * 1024
    private val STOPPED = Any()

    private fun endsHead(bytes: ByteArray): Boolean {
      for (index in 3 until bytes.size) {
        if (bytes[index - 3] == CR && bytes[index - 2] == LF && bytes[index - 1] == CR && bytes[index] == LF) return true
      }
      return false
    }

    private const val CR = '\r'.code.toByte()
    private const val LF = '\n'.code.toByte()

    /** The target of a complete `GET <target> HTTP/x` request line; null for anything else. */
    fun requestTarget(head: ByteArray): String? {
      val end = (1 until head.size).firstOrNull { head[it - 1] == CR && head[it] == LF } ?: return null
      val line = String(head, 0, end - 1, Charsets.ISO_8859_1)
      val parts = line.split(' ')
      if (parts.size != 3 || parts[0] != "GET" || parts[1].isEmpty() || !parts[2].startsWith("HTTP/")) return null
      return parts[1]
    }

    fun responseHead(pageBytes: Int): ByteArray =
      ("HTTP/1.1 200 OK\r\n" +
        "Content-Type: text/html; charset=utf-8\r\n" +
        "Content-Length: $pageBytes\r\n" +
        "Cache-Control: no-store\r\n" +
        // The page loads nothing, and the callback URL it was served at carries the code.
        "Content-Security-Policy: default-src 'none'\r\n" +
        "Referrer-Policy: no-referrer\r\n" +
        "Connection: close\r\n\r\n").toByteArray(Charsets.US_ASCII)
  }
}
