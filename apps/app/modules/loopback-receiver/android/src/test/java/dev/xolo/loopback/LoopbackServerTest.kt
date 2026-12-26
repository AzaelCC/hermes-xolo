package dev.xolo.loopback

import java.io.ByteArrayOutputStream
import java.net.ConnectException
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.Socket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Assume.assumeTrue
import org.junit.Test

class LoopbackServerTest {
  private val page = "<!doctype html><p>Signed in, return to Xolo. ✓</p>"
  private val servers = mutableListOf<LoopbackServer>()

  private fun server(idleTimeoutMs: Int = LoopbackServer.IDLE_TIMEOUT_MS) =
    LoopbackServer(idleTimeoutMs = idleTimeoutMs).also { servers.add(it) }

  @After
  fun stopAll() = servers.forEach { it.stop() }

  @Test
  fun bindsLoopbackOnly() {
    val server = server()
    val port = server.start(page)
    assertTrue(port in 1..65535)
    assertEquals(InetAddress.getByAddress(byteArrayOf(127, 0, 0, 1)), server.boundAddress())
    // Another interface of this machine, if it has one, must not reach the receiver.
    val other = NetworkInterface.getNetworkInterfaces().toList()
      .filter { it.isUp && !it.isLoopback }
      .flatMap { it.inetAddresses.toList() }
      .firstOrNull { it is Inet4Address }
    assumeTrue("no non-loopback IPv4 address to try", other != null)
    try {
      Socket().use { it.connect(InetSocketAddress(other, port), 2_000) }
      fail("connected through $other")
    } catch (_: ConnectException) {
      // Refused, as it should be.
    }
  }

  @Test
  fun answersAGetRequestWithThePageAndQueuesItsTarget() {
    val server = server()
    val port = server.start(page)
    val response = exchange(port, "GET /callback?code=c&state=s HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
    assertPage(response)
    assertEquals("/callback?code=c&state=s", server.next(2_000))
  }

  @Test
  fun answersStrayRequestsAndKeepsAccepting() {
    val server = server()
    val port = server.start(page)
    assertPage(exchange(port, "GET /favicon.ico HTTP/1.1\r\n\r\n"))
    assertPage(exchange(port, "POST /callback?code=c HTTP/1.1\r\nContent-Length: 0\r\n\r\n"))
    assertPage(exchange(port, "not http at all\r\n\r\n"))
    assertPage(exchange(port, "GET /callback?code=c&state=s HTTP/1.1\r\n\r\n"))
    // Only GET targets are queued, in order; the stray requests did not end the session.
    assertEquals("/favicon.ico", server.next(2_000))
    assertEquals("/callback?code=c&state=s", server.next(2_000))
    assertTimesOut(server, 100)
  }

  @Test
  fun answersButNeverReturnsANonGetRequest() {
    val server = server()
    val port = server.start(page)
    // The same path and query as a real callback: only the method differs.
    val callback = "/callback?code=c&state=s"
    assertPage(exchange(port, "POST $callback HTTP/1.1\r\nContent-Length: 0\r\n\r\n"))
    assertPage(exchange(port, "OPTIONS $callback HTTP/1.1\r\n\r\n"))
    // HEAD is answered like any request; the client discards the body.
    Socket("127.0.0.1", port).use { socket ->
      socket.soTimeout = 10_000
      socket.getOutputStream().write("HEAD $callback HTTP/1.1\r\n\r\n".toByteArray(Charsets.US_ASCII))
      assertTrue(readAll(socket).startsWith("HTTP/1.1 200 OK\r\n"))
    }
    assertTimesOut(server, 200)
  }

  @Test
  fun ignoresBytesPastEightKibibytes() {
    // A long idle timeout: the answer must come because the limit was reached, not the timeout.
    val server = server(idleTimeoutMs = 60_000)
    val port = server.start(page)
    val start = System.nanoTime()
    Socket("127.0.0.1", port).use { socket ->
      socket.soTimeout = 10_000
      val out = socket.getOutputStream()
      // A head that never ends: 20 KiB of one header, no blank line, and the socket left open.
      out.write("GET /big HTTP/1.1\r\nX-Filler: ".toByteArray(Charsets.US_ASCII))
      out.write(ByteArray(20 * 1024) { 'a'.code.toByte() })
      out.flush()
      assertPage(readAll(socket))
    }
    assertTrue("answered only after the idle timeout", System.nanoTime() - start < TimeUnit.SECONDS.toNanos(10))
    assertEquals("/big", server.next(2_000))
  }

  @Test
  fun ignoresARequestLineLongerThanTheLimit() {
    val server = server(idleTimeoutMs = 60_000)
    val port = server.start(page)
    val target = "/" + "a".repeat(LoopbackServer.MAX_REQUEST_BYTES)
    assertPage(exchange(port, "GET $target HTTP/1.1\r\n\r\n"))
    assertTimesOut(server, 200)
  }

  @Test
  fun closesAnIdleConnectionWithoutAnswering() {
    val server = server(idleTimeoutMs = 200)
    val port = server.start(page)
    Socket("127.0.0.1", port).use { socket ->
      socket.soTimeout = 5_000
      assertEquals(-1, socket.getInputStream().read())
    }
    Socket("127.0.0.1", port).use { socket ->
      socket.soTimeout = 5_000
      // Half a request, then silence.
      socket.getOutputStream().write("GET /callback HTTP/1.1\r\n".toByteArray(Charsets.US_ASCII))
      assertEquals(-1, socket.getInputStream().read())
    }
    assertTimesOut(server, 100)
    // The session goes on after an idle connection.
    assertPage(exchange(port, "GET /after HTTP/1.1\r\n\r\n"))
    assertEquals("/after", server.next(2_000))
  }

  @Test
  fun queuesRequestsThatArriveBeforeNext() {
    val server = server()
    val port = server.start(page)
    assertPage(exchange(port, "GET /one HTTP/1.1\r\n\r\n"))
    assertPage(exchange(port, "GET /two HTTP/1.1\r\n\r\n"))
    assertEquals("/one", server.next(2_000))
    assertEquals("/two", server.next(2_000))
  }

  @Test
  fun nextWaitsForARequest() {
    val server = server()
    val port = server.start(page)
    var target: String? = null
    val done = CountDownLatch(1)
    thread {
      target = server.next(5_000)
      done.countDown()
    }
    Thread.sleep(100)
    assertPage(exchange(port, "GET /late HTTP/1.1\r\n\r\n"))
    assertTrue(done.await(5, TimeUnit.SECONDS))
    assertEquals("/late", target)
  }

  @Test
  fun nextTimesOut() {
    val server = server()
    server.start(page)
    assertTimesOut(server, 50)
  }

  @Test
  fun nextBeforeStartFails() {
    assertFailsWith("not started") { server().next(50) }
  }

  @Test
  fun stopEndsAWaitingNextAndClosesTheListener() {
    val server = server()
    val port = server.start(page)
    var failure: Exception? = null
    val done = CountDownLatch(1)
    thread {
      try {
        server.next(30_000)
      } catch (error: LoopbackException) {
        failure = error
      }
      done.countDown()
    }
    Thread.sleep(100)
    server.stop()
    assertTrue(done.await(5, TimeUnit.SECONDS))
    assertEquals("loopback receiver stopped", failure?.message)
    try {
      Socket("127.0.0.1", port).close()
      fail("still listening after stop")
    } catch (_: ConnectException) {
      // Closed, as it should be.
    }
    assertFailsWith("not started") { server.next(50) }
  }

  @Test
  fun startDoesNotReuseTheEarlierPort() {
    val server = server()
    val first = server.start(page)
    val second = server.start(page)
    assertNotEquals("the new session reused the earlier port", first, second)
  }

  @Test
  fun startEndsTheEarlierSession() {
    val server = server()
    val first = server.start(page)
    assertPage(exchange(first, "GET /old HTTP/1.1\r\n\r\n"))
    val second = server.start(page)
    assertPage(exchange(second, "GET /new HTTP/1.1\r\n\r\n"))
    assertEquals("/new", server.next(2_000))
    try {
      Socket("127.0.0.1", first).close()
      fail("the first session still listens")
    } catch (_: ConnectException) {
      // Closed, as it should be.
    }
  }

  @Test
  fun requestTargetReadsOnlyACompleteGetRequestLine() {
    fun target(head: String) = LoopbackServer.requestTarget(head.toByteArray(Charsets.ISO_8859_1))
    assertEquals("/callback?code=c", target("GET /callback?code=c HTTP/1.1\r\n\r\n"))
    assertEquals("/a", target("GET /a HTTP/1.0\r\n"))
    assertNull(target("GET /a HTTP/1.1"))
    assertNull(target("HEAD /a HTTP/1.1\r\n"))
    assertNull(target("get /a HTTP/1.1\r\n"))
    assertNull(target("GET  /a HTTP/1.1\r\n"))
    assertNull(target("GET /a\r\n"))
    assertNull(target("GET /a b HTTP/1.1\r\n"))
    assertNull(target("GET /a FTP/1\r\n"))
    assertNull(target(""))
  }

  private fun exchange(port: Int, request: String): String =
    Socket("127.0.0.1", port).use { socket ->
      socket.soTimeout = 10_000
      socket.getOutputStream().apply {
        write(request.toByteArray(Charsets.ISO_8859_1))
        flush()
      }
      readAll(socket)
    }

  private fun readAll(socket: Socket): String {
    val bytes = ByteArrayOutputStream()
    val input = socket.getInputStream()
    val buffer = ByteArray(4096)
    while (true) {
      val count = input.read(buffer)
      if (count < 0) break
      bytes.write(buffer, 0, count)
    }
    return bytes.toString(Charsets.UTF_8.name())
  }

  private fun assertPage(response: String) {
    val (head, body) = response.split("\r\n\r\n", limit = 2).let { it[0] to it.getOrElse(1) { "" } }
    assertTrue("status: $head", head.startsWith("HTTP/1.1 200 OK\r\n"))
    assertTrue(head.contains("Content-Length: ${page.toByteArray(Charsets.UTF_8).size}\r\n"))
    assertTrue(head.contains("Content-Type: text/html; charset=utf-8"))
    assertTrue(head.contains("Cache-Control: no-store"))
    assertEquals(page, body)
  }

  private fun assertTimesOut(server: LoopbackServer, timeoutMs: Long) =
    assertFailsWith("timed out") { server.next(timeoutMs) }

  private fun assertFailsWith(message: String, work: () -> Unit) {
    try {
      work()
      fail("expected a failure mentioning \"$message\"")
    } catch (error: LoopbackException) {
      assertTrue("${error.message}", error.message.orEmpty().contains(message))
    }
  }
}
