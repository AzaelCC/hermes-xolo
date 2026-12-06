package io.github.azaelcc.xolo.protocol

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

/**
 * One server→client request (approval, clarify, secret, …), as handed to a [ServerRequestHandler].
 *
 * Answering is idempotent: the first [respond] or [fail] that reaches a transport wins and later
 * ones are no-ops. A request re-delivered after a reconnect (`open_requests`) keeps its id, so a stale
 * card answering twice sends nothing. An answer returns `false` when nothing was sent (no transport
 * bound, or the send threw); the request then stays unanswered, so the UI keeps it up and a later
 * answer on a reattached transport still goes through.
 */
public class ServerRequest internal constructor(
    public val id: String,
    public val method: String,
    public val params: JsonObject,
    /** Delivered from a reconnect replay rather than live; a handler already showing it can skip re-notifying. */
    public val replayed: Boolean,
    private val transmit: (JsonObject) -> Boolean,
    private val backendCountsDeclines: () -> Boolean,
) {
    private var settled = false

    /** The session blocked on the answer, when the request names one. */
    public val sessionId: String?
        get() = params["session_id"]?.let { runCatching { it.jsonPrimitive.contentOrNull }.getOrNull() }

    /** The params decoded as [type]'s params. */
    public fun <P> paramsAs(type: ServerRequestType<P, *>): P = GatewayJson.decodeFromJsonElement(type.params, params)

    /** Answer with a typed [result]. */
    public fun <R> respond(type: ServerRequestType<*, R>, result: R): Boolean =
        respond(GatewayJson.encodeToJsonElement(type.result, result))

    /** Answer with a raw JSON [result]. */
    public fun respond(result: JsonElement): Boolean = send(buildJsonObject { put("result", result) })

    /** Answer with a JSON-RPC error; the backend treats the request as unanswered. */
    public fun fail(code: Int, message: String): Boolean = send(
        buildJsonObject {
            put("error", buildJsonObject {
                put("code", code)
                put("message", message)
            })
        },
    )

    /**
     * "No window here shows this session." Sent only to a backend that counts it as one client
     * declining rather than as the answer (`client.capabilities` → `declines_not_shown`); an older
     * backend would settle on the first error, so there this stays silent.
     */
    public fun decline(message: String) {
        if (backendCountsDeclines()) fail(JsonRpcCodes.SESSION_NOT_SHOWN, message)
    }

    @Synchronized
    private fun send(body: JsonObject): Boolean {
        if (settled) return true
        val frame = buildJsonObject {
            put("jsonrpc", "2.0")
            put("id", id)
            body.forEach { (key, value) -> put(key, value) }
        }
        if (!transmit(frame)) return false
        settled = true
        return true
    }

    override fun toString(): String = "ServerRequest($method, id=$id, replayed=$replayed)"
}

/** Handles one server request. Return `true` when this handler took it; `false` lets the next one try. */
public fun interface ServerRequestHandler {
    public fun handle(request: ServerRequest): Boolean
}
