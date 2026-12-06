package io.github.azaelcc.xolo.protocol

import io.github.azaelcc.xolo.protocol.contract.CanonicalClientIdentity
import io.github.azaelcc.xolo.protocol.contract.ClientCapabilitiesParams
import io.github.azaelcc.xolo.protocol.contract.GatewayMethods
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import kotlin.time.ComparableTimeMark
import kotlin.time.Duration
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TimeSource

/** Carries one serialized frame to the gateway. Throws when the frame cannot be sent. */
public fun interface JsonRpcTransport {
    public fun send(text: String)
}

/** What resets the heartbeat deadline. */
public enum class HeartbeatLiveness {
    /** Only a ping answer or a response to one of our requests: a gateway that streams but cannot answer is dead. */
    RESPONSE,

    /** Any inbound frame, notifications included. What Hermes' own WebSocket clients use. */
    ANY_INBOUND,
}

/** What the bound connection's gateway said it supports (`client.capabilities`). Reset on every attach. */
public data class BackendCapabilities(
    /** `decline` counts as one client abstaining rather than as the answer. */
    val declinesNotShown: Boolean = false,
    /** The canonical owner admits `clarify_batch` on `prompt.submit`. */
    val canonicalClarifyBatch: Boolean = false,
    /** The gateway keeps `client.activity` reports; send none otherwise. */
    val clientActivity: Boolean = false,
    /** Cursor-paged `projects.tree` / `projects.project_sessions`. */
    val projectSessionsPaging: Boolean = false,
)

/**
 * The transport-agnostic half of a gateway connection, ported from Hermes' `json-rpc-channel.ts`:
 * request ids, per-call timeouts and cancellation, error mapping, event decoding, server→client
 * requests, the `client.capabilities` handshake and the `gateway.ping` heartbeat.
 *
 * The owner (the WebSocket client in `:hermes-client`) [attach]es a [JsonRpcTransport] per connection
 * and feeds every inbound text frame to [handleFrame]. Callbacks on [Listener] run on the thread that
 * called [handleFrame]; they must not block.
 *
 * @param scope runs the heartbeat and the capabilities handshake; cancel it to stop the channel.
 */
public class JsonRpcChannel(
    private val scope: CoroutineScope,
    private val options: Options = Options(),
    private val listener: Listener = object : Listener {},
    private val timeSource: TimeSource.WithComparableMarks = TimeSource.Monotonic,
) {
    public data class Options(
        val requestTimeout: Duration = 120.seconds,
        val heartbeatInterval: Duration = 15.seconds,
        val heartbeatDeadline: Duration = 45.seconds,
        val heartbeatLiveness: HeartbeatLiveness = HeartbeatLiveness.ANY_INBOUND,
        val requestIdPrefix: String = "r",
        /** Sent once per connection after `gateway.ready`, for attribution only. */
        val clientIdentity: CanonicalClientIdentity? = null,
    )

    public interface Listener {
        /** A decoded `event` notification. */
        public fun onEvent(event: GatewayEvent) {}

        /** An `event` frame whose envelope did not decode (the payload is not checked here). */
        public fun onMalformedEvent(params: JsonElement, error: SerializationException) {}

        /** The heartbeat deadline passed or a ping could not be sent. Drop the transport and reconnect. */
        public fun onHeartbeatFailure(error: Throwable) {}

        /** A server request no handler took. It has already been answered `-32601`. */
        public fun onUnhandledRequest(request: ServerRequest) {}

        /** A server request handler threw. The request has already been answered `-32603`. */
        public fun onRequestHandlerError(error: Throwable, request: ServerRequest) {}

        /** An error frame with no request id, like the gateway's `-32700` parse-error reply. */
        public fun onUncorrelatedError(error: JsonRpcException) {}
    }

    private val lock = Any()
    private var nextId = 0L
    private val pending = HashMap<String, CompletableDeferred<JsonElement>>()
    private var transport: JsonRpcTransport? = null
    private var heartbeatJob: Job? = null
    private var heartbeatSequence = 0L
    private val outstandingPings = LinkedHashSet<String>()
    private var lastLivenessAt: ComparableTimeMark = timeSource.markNow()
    private var announcedTo: JsonRpcTransport? = null
    private var capabilitiesReady: CompletableDeferred<Unit>? = null
    private val requestHandlers = mutableListOf<ServerRequestHandler>()

    /** The bound connection's capabilities; defaults until its `client.capabilities` answer arrives. */
    @Volatile
    public var capabilities: BackendCapabilities = BackendCapabilities()
        private set

    public val connected: Boolean get() = synchronized(lock) { transport != null }

    /** Waits until the bound connection's capabilities handshake settles (it never fails). */
    public suspend fun awaitCapabilities() {
        synchronized(lock) { capabilitiesReady }?.await()
    }

    /** Bind a new connection. The previous one's heartbeat stops; its pending calls are the owner's to [detach]. */
    public fun attach(transport: JsonRpcTransport) {
        stopHeartbeat()
        synchronized(lock) {
            this.transport = transport
            lastLivenessAt = timeSource.markNow()
            capabilities = BackendCapabilities()
            capabilitiesReady = null
        }
    }

    /** Drop the transport and fail every in-flight call with [error]. */
    public fun detach(error: Throwable) {
        stopHeartbeat()
        val calls = synchronized(lock) {
            transport = null
            capabilities = BackendCapabilities()
            capabilitiesReady = null
            pending.values.toList().also { pending.clear() }
        }
        calls.forEach { it.completeExceptionally(error) }
    }

    /** True while [transport] is the bound connection; owners ignore callbacks from stale sockets with this. */
    public fun owns(transport: JsonRpcTransport): Boolean = synchronized(lock) { this.transport === transport }

    /** Call a typed method. Cancelling the caller drops the pending call; server-side cancellation is its own RPC. */
    public suspend fun <P, R> call(method: RpcMethod<P, R>, params: P, timeout: Duration = options.requestTimeout): R {
        val encoded = GatewayJson.encodeToJsonElement(method.params, params) as? JsonObject
            ?: throw IllegalArgumentException("${method.name} params must encode to a JSON object")
        return GatewayJson.decodeFromJsonElement(method.result, request(method.name, encoded, timeout))
    }

    /** Call a method by name with raw JSON params. A zero or infinite [timeout] waits forever. */
    public suspend fun request(
        method: String,
        params: JsonObject = JsonObject(emptyMap()),
        timeout: Duration = options.requestTimeout,
    ): JsonElement {
        val response = CompletableDeferred<JsonElement>()
        val (id, transport) = synchronized(lock) {
            val transport = transport ?: throw GatewayNotConnectedException()
            val id = "${options.requestIdPrefix}${++nextId}"
            pending[id] = response
            id to transport
        }
        try {
            transport.send(frame(id, method, params))
            if (!timeout.isPositive() || timeout.isInfinite()) return response.await()
            return withTimeoutOrNull(timeout) { response.await() } ?: throw RequestTimeoutException(method, timeout)
        } finally {
            synchronized(lock) { pending.remove(id) }
        }
    }

    /**
     * Register a server request handler. Handlers are tried in registration order until one takes the
     * request; one nobody takes is answered `-32601`, so the gateway never waits out its deadline
     * against a client that cannot answer (clarify blocks for up to an hour).
     *
     * @return a function that unregisters the handler.
     */
    public fun onRequest(handler: ServerRequestHandler): () -> Unit {
        synchronized(lock) { requestHandlers += handler }
        return { synchronized(lock) { requestHandlers -= handler } }
    }

    /**
     * Deliver a server request to the handlers. Live requests arrive through [handleFrame]; replies to
     * `session.resume`, `session.activate` and `session.events.since` carry `open_requests`, which the
     * channel re-delivers itself with `replayed = true` before the caller sees the result.
     *
     * @return whether a handler took it.
     */
    public fun deliverRequest(id: String, method: String, params: JsonObject, replayed: Boolean = false): Boolean {
        val request = ServerRequest(
            id = id,
            method = method,
            params = params,
            replayed = replayed,
            transmit = ::transmit,
            backendCountsDeclines = { capabilities.declinesNotShown },
        )
        val handlers = synchronized(lock) { requestHandlers.toList() }
        for (handler in handlers) {
            val taken = try {
                handler.handle(request)
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                request.fail(JsonRpcCodes.INTERNAL_ERROR, "server request handler crashed: $method")
                listener.onRequestHandlerError(error, request)
                return false
            }
            if (taken) return true
        }
        request.fail(JsonRpcCodes.METHOD_NOT_FOUND, "no handler for server request: $method")
        listener.onUnhandledRequest(request)
        return false
    }

    /**
     * Route one inbound frame: a response settles its call, an error without an id goes to
     * [Listener.onUncorrelatedError], an `event` goes to [Listener.onEvent], a server request to the
     * handlers. Returns the decoded frame, or `null` when the text was not a JSON object.
     */
    public fun handleFrame(text: String): JsonObject? {
        val frame = try {
            GatewayJson.parseToJsonElement(text) as? JsonObject
        } catch (_: SerializationException) {
            null
        } ?: return null

        if (options.heartbeatLiveness == HeartbeatLiveness.ANY_INBOUND) markAlive()

        val id = frame["id"]
        val method = frame.string("method")
        when {
            id is JsonPrimitive && id.isString && method != null && method != "event" ->
                deliverRequest(id.content, method, frame["params"] as? JsonObject ?: JsonObject(emptyMap()))
            id != null && id !is JsonNull -> settleResponse((id as? JsonPrimitive)?.content, frame)
            frame["error"] != null -> listener.onUncorrelatedError(JsonRpcException.fromFrame(frame["error"]))
            method == "event" -> frame["params"]?.let(::dispatchEvent)
        }
        return frame
    }

    /**
     * Start the `gateway.ping` keepalive on the bound transport. Call it only when `gateway.ready`
     * advertised `heartbeat`; an older gateway answers `-32601` and would never count as alive.
     *
     * A silent drop (sleep, proxy idle timeout, VPN switch) kills a socket without a close event; the
     * heartbeat is what notices.
     */
    public fun startHeartbeat() {
        stopHeartbeat()
        val interval = options.heartbeatInterval
        val deadline = options.heartbeatDeadline
        val transport = synchronized(lock) {
            lastLivenessAt = timeSource.markNow()
            transport
        } ?: return
        if (!interval.isPositive() || !deadline.isPositive()) return

        val job = scope.launch {
            // Silence is judged against the last ping actually sent. One late tick (the process was
            // stalled, not the peer) earns one more probe before the deadline drops the socket.
            var lastPingAt: ComparableTimeMark? = null
            var lastTickAt = timeSource.markNow()
            var previousTickLate = false
            var graceProbeSent = false
            while (true) {
                delay(interval)
                if (!owns(transport)) return@launch
                val now = timeSource.markNow()
                val late = now - lastTickAt >= interval * LATE_TICK_INTERVALS
                val stalled = late && !previousTickLate
                lastTickAt = now
                previousTickLate = late

                val liveness = synchronized(lock) { lastLivenessAt }
                val unanswered = lastPingAt != null && lastPingAt > liveness
                if (!unanswered) graceProbeSent = false
                if (unanswered && now - liveness >= deadline) {
                    if (!stalled || graceProbeSent) {
                        failHeartbeat(HeartbeatTimeoutException())
                        return@launch
                    }
                    graceProbeSent = true
                }

                val id = synchronized(lock) {
                    val id = "heartbeat-${++heartbeatSequence}"
                    outstandingPings += id
                    // A gateway that streams but never answers pings (ANY_INBOUND) must not grow this set.
                    if (outstandingPings.size > MAX_OUTSTANDING_PINGS) outstandingPings.remove(outstandingPings.first())
                    id
                }
                lastPingAt = now
                try {
                    transport.send(frame(id, "gateway.ping", JsonObject(emptyMap())))
                } catch (error: Exception) {
                    failHeartbeat(error)
                    return@launch
                }
            }
        }
        synchronized(lock) { heartbeatJob = job }
    }

    public fun stopHeartbeat() {
        val job = synchronized(lock) {
            outstandingPings.clear()
            heartbeatJob.also { heartbeatJob = null }
        }
        job?.cancel()
    }

    // ── internals ────────────────────────────────────────────────────────────────────────────────

    private fun failHeartbeat(error: Throwable) {
        stopHeartbeat()
        listener.onHeartbeatFailure(error)
    }

    private fun markAlive() {
        synchronized(lock) { lastLivenessAt = timeSource.markNow() }
    }

    /** Send a frame on the current transport. False when none is bound or the send threw. */
    private fun transmit(frame: JsonObject): Boolean {
        val transport = synchronized(lock) { transport } ?: return false
        return try {
            transport.send(frame.toString())
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun settleResponse(id: String?, frame: JsonObject) {
        if (id == null) return
        val call = synchronized(lock) {
            if (outstandingPings.remove(id)) {
                lastLivenessAt = timeSource.markNow()
                return
            }
            pending.remove(id)?.also { lastLivenessAt = timeSource.markNow() }
        } ?: return

        val error = frame["error"]
        if (error != null && error !is JsonNull) {
            call.completeExceptionally(JsonRpcException.fromFrame(error))
            return
        }
        val result = frame["result"] ?: JsonNull
        // Open server requests cannot ride the event replay (they are not events), so they are
        // re-delivered here, over the connection that owns them, before the caller sees the result.
        deliverOpenRequests(result)
        call.complete(result)
    }

    private fun deliverOpenRequests(result: JsonElement) {
        val open = (result as? JsonObject)?.get("open_requests") as? kotlinx.serialization.json.JsonArray ?: return
        for (entry in open) {
            val request = entry as? JsonObject ?: continue
            val id = request.string("id") ?: continue
            val method = request.string("method") ?: continue
            deliverRequest(id, method, request["params"] as? JsonObject ?: JsonObject(emptyMap()), replayed = true)
        }
    }

    private fun dispatchEvent(params: JsonElement) {
        if ((params as? JsonObject)?.string("type") == null) return
        val event = try {
            GatewayJson.decodeFromJsonElement(GatewayEvent.serializer(), params)
        } catch (error: SerializationException) {
            listener.onMalformedEvent(params, error)
            return
        }
        if (event.type == "gateway.ready") advertiseCapabilities()
        listener.onEvent(event)
    }

    /**
     * Tell the gateway, once per `gateway.ready`, that this client answers server requests. Without
     * it the gateway treats a WebSocket client as one that predates them and fails every clarify and
     * approval immediately. The client identity follows in a call of its own, once per connection, so
     * an older gateway that refuses it keeps the first.
     */
    private fun advertiseCapabilities() {
        val ready = CompletableDeferred<Unit>()
        val (transport, announce) = synchronized(lock) {
            val transport = transport ?: return
            capabilitiesReady = ready
            val announce = announcedTo !== transport && options.clientIdentity != null
            announcedTo = transport
            transport to announce
        }
        // UNDISPATCHED: the frames go out now, in this order, ahead of anything the owner sends next.
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            try {
                val result = call(GatewayMethods.ClientCapabilities, ClientCapabilitiesParams(serverRequests = true))
                if (owns(transport)) {
                    capabilities = BackendCapabilities(
                        declinesNotShown = result.declinesNotShown,
                        canonicalClarifyBatch = result.canonicalClarifyBatch,
                        clientActivity = result.clientActivity,
                        projectSessionsPaging = result.projectSessionsPaging,
                    )
                }
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                // An older gateway refuses the call; it simply has none of these capabilities.
            } finally {
                ready.complete(Unit)
            }
        }
        if (announce) {
            scope.launch(start = CoroutineStart.UNDISPATCHED) {
                try {
                    call(GatewayMethods.ClientCapabilities, ClientCapabilitiesParams(client = options.clientIdentity))
                } catch (error: Exception) {
                    if (error is CancellationException) throw error
                }
            }
        }
    }

    private fun frame(id: String, method: String, params: JsonObject): String = buildJsonObject {
        put("jsonrpc", "2.0")
        put("id", id)
        put("method", method)
        put("params", params)
    }.toString()

    private fun JsonObject.string(key: String): String? =
        (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

    private companion object {
        /** A tick this many intervals late ran behind a local stall; the gap says nothing about the peer. */
        const val LATE_TICK_INTERVALS = 1.5
        const val MAX_OUTSTANDING_PINGS = 8
    }
}
