package io.github.azaelcc.xolo.protocol

import io.github.azaelcc.xolo.protocol.contract.ApprovalChoice
import io.github.azaelcc.xolo.protocol.contract.ApprovalResult
import io.github.azaelcc.xolo.protocol.contract.CanonicalClientIdentity
import io.github.azaelcc.xolo.protocol.contract.GatewayNotifications
import io.github.azaelcc.xolo.protocol.contract.ServerRequests
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.IOException
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertTrue
import kotlin.time.Duration.Companion.seconds

@OptIn(ExperimentalCoroutinesApi::class)
class JsonRpcChannelTest {

    private class RecordingTransport : JsonRpcTransport {
        val sent = mutableListOf<JsonObject>()
        var failing = false

        override fun send(text: String) {
            if (failing) throw IOException("socket closed")
            sent += Json.parseToJsonElement(text).jsonObject
        }

        fun last(method: String) = sent.last { it["method"]?.jsonPrimitive?.content == method }
        fun answers() = sent.filter { "method" !in it }
    }

    private class RecordingListener : JsonRpcChannel.Listener {
        val events = mutableListOf<GatewayEvent>()
        val unhandled = mutableListOf<ServerRequest>()
        val crashed = mutableListOf<Throwable>()
        val heartbeatFailures = mutableListOf<Throwable>()
        val uncorrelated = mutableListOf<JsonRpcException>()
        val malformed = mutableListOf<Throwable>()

        override fun onEvent(event: GatewayEvent) { events += event }
        override fun onUnhandledRequest(request: ServerRequest) { unhandled += request }
        override fun onRequestHandlerError(error: Throwable, request: ServerRequest) { crashed += error }
        override fun onHeartbeatFailure(error: Throwable) { heartbeatFailures += error }
        override fun onUncorrelatedError(error: JsonRpcException) { uncorrelated += error }
        override fun onMalformedEvent(params: kotlinx.serialization.json.JsonElement, error: kotlinx.serialization.SerializationException) {
            malformed += error
        }
    }

    private class Harness(scope: CoroutineScope, test: TestScope, options: JsonRpcChannel.Options) {
        val transport = RecordingTransport()
        val listener = RecordingListener()
        val channel = JsonRpcChannel(scope, options, listener, test.testScheduler.timeSource).also { it.attach(transport) }

        fun reply(id: String, result: String) = channel.handleFrame("""{"jsonrpc":"2.0","id":"$id","result":$result}""")
    }

    private fun TestScope.harness(options: JsonRpcChannel.Options = JsonRpcChannel.Options()) =
        Harness(backgroundScope, this, options)

    @Test
    fun `a response settles its request`() = runTest {
        val h = harness()
        val call = async { h.channel.request("session.list", buildJsonObject { put("limit", 5) }) }
        runCurrent()
        val frame = h.transport.last("session.list")
        assertEquals("2.0", frame.getValue("jsonrpc").jsonPrimitive.content)
        assertEquals("r1", frame.getValue("id").jsonPrimitive.content)
        assertEquals(5, frame.getValue("params").jsonObject.getValue("limit").jsonPrimitive.int)

        h.reply("r1", """{"sessions":[]}""")
        assertEquals("""{"sessions":[]}""", call.await().toString())
    }

    @Test
    fun `an error response becomes a JsonRpcException with its reason`() = runTest {
        val h = harness()
        val call = async { runCatching { h.channel.request("session.steer") } }
        runCurrent()
        h.channel.handleFrame("""{"id":"r1","error":{"code":4009,"message":"busy","data":{"reason":"stale_generation"}}}""")
        val error = assertIs<JsonRpcException>(call.await().exceptionOrNull())
        assertEquals(4009, error.code)
        assertEquals("busy", error.message)
        assertTrue(error.isUndeliveredCorrection)
    }

    @Test
    fun `a request times out on the channel clock`() = runTest {
        val h = harness(JsonRpcChannel.Options(requestTimeout = 10.seconds))
        val call = async { runCatching { h.channel.request("slow.method") } }
        advanceTimeBy(9.seconds)
        assertFalse(call.isCompleted)
        advanceTimeBy(2.seconds)
        assertIs<RequestTimeoutException>(call.await().exceptionOrNull())
        h.reply("r1", "{}") // a late answer for a call that gave up is ignored
    }

    @Test
    fun `detach fails every call in flight`() = runTest {
        val h = harness()
        val calls = (1..3).map { async { runCatching { h.channel.request("m$it") } } }
        runCurrent()
        val reason = IOException("gone")
        h.channel.detach(reason)
        calls.forEach { assertEquals(reason.message, it.await().exceptionOrNull()?.message) }
        assertFalse(h.channel.connected)
        assertFailsWith<GatewayNotConnectedException> { h.channel.request("after") }
    }

    @Test
    fun `a failed send fails the call instead of leaving it pending`() = runTest {
        val h = harness()
        h.transport.failing = true
        assertFailsWith<IOException> { h.channel.request("m") }
    }

    @Test
    fun `a handler answers a server request exactly once`() = runTest {
        val h = harness()
        h.channel.onRequest { request ->
            val params = request.paramsAs(ServerRequests.Approval)
            assertEquals("ls", params.command)
            request.respond(ServerRequests.Approval, ApprovalResult(choice = ApprovalChoice.ONCE))
            request.respond(ServerRequests.Approval, ApprovalResult(choice = ApprovalChoice.DENY))
            true
        }
        h.channel.handleFrame(
            """{"jsonrpc":"2.0","id":"q7","method":"approval","params":{"session_id":"s1","request_id":"a1","command":"ls"}}""",
        )
        val answers = h.transport.answers()
        assertEquals(1, answers.size)
        assertEquals("q7", answers.single().getValue("id").jsonPrimitive.content)
        assertEquals("""{"choice":"once"}""", answers.single().getValue("result").toString())
    }

    @Test
    fun `a server request nobody takes is refused at once`() = runTest {
        val h = harness()
        h.channel.onRequest { false }
        h.channel.handleFrame("""{"id":"q1","method":"clarify","params":{}}""")
        val error = h.transport.answers().single().getValue("error").jsonObject
        assertEquals(JsonRpcCodes.METHOD_NOT_FOUND, error.getValue("code").jsonPrimitive.int)
        assertEquals("clarify", h.listener.unhandled.single().method)
    }

    @Test
    fun `a crashing handler still answers so Hermes does not wait out its deadline`() = runTest {
        val h = harness()
        h.channel.onRequest { error("boom") }
        h.channel.handleFrame("""{"id":"q1","method":"clarify","params":{}}""")
        val error = h.transport.answers().single().getValue("error").jsonObject
        assertEquals(JsonRpcCodes.INTERNAL_ERROR, error.getValue("code").jsonPrimitive.int)
        assertEquals("boom", h.listener.crashed.single().message)
    }

    @Test
    fun `an answer with no transport reports false and a later answer still goes out`() = runTest {
        val h = harness()
        val held = mutableListOf<ServerRequest>()
        h.channel.onRequest { held += it; true }
        h.channel.handleFrame("""{"id":"q1","method":"clarify","params":{}}""")
        h.transport.failing = true
        assertFalse(held.single().respond(JsonPrimitive("x")))
        h.transport.failing = false
        assertTrue(held.single().respond(JsonPrimitive("y")))
        assertEquals("\"y\"", h.transport.answers().single().getValue("result").toString())
    }

    @Test
    fun `open requests in a resume reply are re-delivered before the caller resumes`() = runTest {
        val h = harness()
        val seen = mutableListOf<ServerRequest>()
        h.channel.onRequest { seen += it; true }
        val call = async {
            h.channel.request("session.resume").also { assertEquals(1, seen.size, "delivered before the result") }
        }
        runCurrent()
        h.reply("r1", """{"open_requests":[{"id":"q9","method":"approval","params":{"session_id":"s1"}}]}""")
        call.await()
        assertTrue(seen.single().replayed)
        assertEquals("s1", seen.single().sessionId)
    }

    @Test
    fun `gateway ready triggers the capabilities handshake and announces the client once`() = runTest {
        val identity = CanonicalClientIdentity(name = "xolo", version = "0.1.0", kind = "mobile")
        val h = harness(JsonRpcChannel.Options(clientIdentity = identity))
        val ready = """{"method":"event","params":{"type":"gateway.ready","payload":{"skin":{},"change_events":true,"replay_epoch":"e1"}}}"""
        h.channel.handleFrame(ready)

        val calls = h.transport.sent.filter { it["method"]?.jsonPrimitive?.content == "client.capabilities" }
        assertEquals("""{"server_requests":true}""", calls[0].getValue("params").toString())
        assertEquals("""{"client":{"name":"xolo","version":"0.1.0","kind":"mobile"}}""", calls[1].getValue("params").toString())

        h.reply(calls[0].getValue("id").jsonPrimitive.content, """{"server_requests":["approval"],"declines_not_shown":true}""")
        h.channel.awaitCapabilities()
        assertTrue(h.channel.capabilities.declinesNotShown)
        assertEquals("gateway.ready", h.listener.events.single().type)

        h.channel.handleFrame(ready)
        val again = h.transport.sent.count { it["method"]?.jsonPrimitive?.content == "client.capabilities" }
        assertEquals(3, again, "a second ready re-advertises server requests but not the identity")
    }

    @Test
    fun `events reach the listener and a broken envelope is reported, not thrown`() = runTest {
        val h = harness()
        h.channel.handleFrame("""{"method":"event","params":{"type":"message.delta","seq":3,"payload":{"text":"hi"}}}""")
        h.channel.handleFrame("""{"method":"event","params":{"type":"message.delta","seq":"three"}}""")
        h.channel.handleFrame("not json")
        h.channel.handleFrame("""{"error":{"code":-32700,"message":"parse error"}}""")

        assertEquals("hi", h.listener.events.single().payloadAs(GatewayNotifications.MessageDelta)?.text)
        assertEquals(1, h.listener.malformed.size)
        assertEquals(-32700, h.listener.uncorrelated.single().code)
    }

    @Test
    fun `an unanswered heartbeat drops the connection after the deadline`() = runTest {
        val h = harness(JsonRpcChannel.Options(heartbeatLiveness = HeartbeatLiveness.RESPONSE))
        h.channel.startHeartbeat()
        advanceTimeBy(44.seconds)
        assertTrue(h.listener.heartbeatFailures.isEmpty())
        assertEquals(2, h.transport.sent.count { it["method"]?.jsonPrimitive?.content == "gateway.ping" })
        advanceTimeBy(2.seconds)
        assertIs<HeartbeatTimeoutException>(h.listener.heartbeatFailures.single())
    }

    @Test
    fun `answered pings keep the connection alive`() = runTest {
        val h = harness(JsonRpcChannel.Options(heartbeatLiveness = HeartbeatLiveness.RESPONSE))
        h.channel.startHeartbeat()
        repeat(20) {
            advanceTimeBy(15.seconds)
            runCurrent()
            h.reply(h.transport.last("gateway.ping").getValue("id").jsonPrimitive.content, "{}")
        }
        assertTrue(h.listener.heartbeatFailures.isEmpty())
    }

    @Test
    fun `with any-inbound liveness a streaming gateway counts as alive`() = runTest {
        val h = harness(JsonRpcChannel.Options(heartbeatLiveness = HeartbeatLiveness.ANY_INBOUND))
        h.channel.startHeartbeat()
        repeat(20) {
            advanceTimeBy(15.seconds)
            runCurrent()
            h.channel.handleFrame("""{"method":"event","params":{"type":"message.delta","payload":{"text":"."}}}""")
        }
        assertTrue(h.listener.heartbeatFailures.isEmpty())
    }
}
