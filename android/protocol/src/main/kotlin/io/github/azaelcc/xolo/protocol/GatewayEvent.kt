package io.github.azaelcc.xolo.protocol

import io.github.azaelcc.xolo.protocol.contract.GatewayNotifications
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * One `event` notification's params: the event [type], its [payload], and the stamps the gateway
 * puts beside them. The payload stays raw JSON here; decode it with [payloadAs], so an event this
 * build cannot decode is reported instead of breaking the stream it arrived on.
 */
@Serializable
public data class GatewayEvent(
    val type: String,
    val payload: JsonElement? = null,
    @SerialName("session_id") val sessionId: String? = null,
    /** Per-session monotonic counter; absent on session-less broadcasts. Drives replay after a reconnect. */
    val seq: Long? = null,
    /** Replay generation; a change means sequence numbers restarted and a replay cannot bridge the gap. */
    @SerialName("replay_epoch") val replayEpoch: String? = null,
    /** Canonical gateways: the owner's runtime epoch. */
    @SerialName("authority_epoch") val authorityEpoch: Long? = null,
    /** Canonical gateways: the execution generation the event belongs to. */
    @SerialName("execution_generation") val executionGeneration: Long? = null,
    /** Canonical gateways: the admission id of the turn the event belongs to. */
    @SerialName("admission_id") val admissionId: String? = null,
) {
    /** The contract entry for [type], or `null` for an event this build does not know. */
    public val notification: Notification<*>? get() = GatewayNotifications.byName[type]

    /**
     * The payload decoded as [notification]'s type, or `null` when this event is another type.
     *
     * @throws SerializationException when the payload does not match the contract.
     */
    public fun <P> payloadAs(notification: Notification<P>): P? {
        if (notification.name != type) return null
        return GatewayJson.decodeFromJsonElement(notification.payload, payload ?: JsonObject(emptyMap()))
    }
}
