package io.github.azaelcc.xolo.protocol

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlin.time.Duration

/** Error codes the gateway and Xolo use on the wire. */
public object JsonRpcCodes {
    /** "Method not found": sent for a server request no handler took. */
    public const val METHOD_NOT_FOUND: Int = -32601

    /** "Internal error": sent when a server request handler crashed. */
    public const val INTERNAL_ERROR: Int = -32603

    /** A window-owned request's session is not shown on this client (`tui_gateway/server_requests.py`). */
    public const val SESSION_NOT_SHOWN: Int = 4404
}

/** The gateway answered a request with a JSON-RPC error. [data] carries structured detail, often a `reason`. */
public class JsonRpcException(
    message: String,
    public val code: Int?,
    public val data: JsonElement?,
) : Exception(message) {
    /** `data.reason`, the machine-readable refusal reason when the gateway gives one. */
    public val reason: String?
        get() = ((data as? JsonObject)?.get("reason"))?.let { runCatching { it.jsonPrimitive.contentOrNull }.getOrNull() }

    /**
     * `session.steer` / `session.redirect` refused before the text reached any agent: the turn the
     * client believed busy is gone or cannot take a correction. The words are safe to send as the next
     * prompt, never to retry as a control.
     */
    public val isUndeliveredCorrection: Boolean
        get() = reason in UNDELIVERED_CORRECTION_REASONS

    internal companion object {
        private val UNDELIVERED_CORRECTION_REASONS = setOf("execution_not_ready", "stale_generation", "unsupported_control")

        fun fromFrame(raw: JsonElement?, fallbackMessage: String = "Hermes RPC failed"): JsonRpcException {
            val error = raw as? JsonObject
            val message = error?.get("message")?.let { runCatching { it.jsonPrimitive.contentOrNull }.getOrNull() }
            val code = error?.get("code")?.let { runCatching { it.jsonPrimitive.intOrNull }.getOrNull() }
            return JsonRpcException(message?.takeIf { it.isNotEmpty() } ?: fallbackMessage, code, error?.get("data"))
        }
    }
}

/** A request was made while no transport was attached. */
public class GatewayNotConnectedException : IllegalStateException("gateway not connected")

/** The gateway did not answer [method] within [timeout]. */
public class RequestTimeoutException(public val method: String, public val timeout: Duration) :
    Exception("request timed out after $timeout: $method")

/** The heartbeat found the connection dead. The owner drops the transport and reconnects. */
public class HeartbeatTimeoutException : Exception("gateway heartbeat acknowledgement timed out")
