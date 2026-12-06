package io.github.azaelcc.xolo.protocol

import kotlinx.serialization.KSerializer
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.Json

/**
 * The one JSON configuration for the gateway wire.
 *
 * - Unknown keys are ignored: a newer Hermes may add fields.
 * - A `null` where Kotlin has a non-null default takes the default.
 * - Defaults are not encoded: an optional parameter Xolo leaves alone stays off the wire, so the
 *   server applies its own default.
 */
public val GatewayJson: Json = Json {
    ignoreUnknownKeys = true
    coerceInputValues = true
    encodeDefaults = false
}

/** A client→server method: its wire name and how to encode its params and decode its result. */
public class RpcMethod<P, R>(
    public val name: String,
    public val params: KSerializer<P>,
    public val result: KSerializer<R>,
) {
    override fun toString(): String = "RpcMethod($name)"
}

/** A server→client request: Hermes asks, the client answers with [R]. */
public class ServerRequestType<P, R>(
    public val name: String,
    public val params: KSerializer<P>,
    public val result: KSerializer<R>,
) {
    override fun toString(): String = "ServerRequestType($name)"
}

/** An event notification: its `type` and payload. */
public class Notification<P>(
    public val name: String,
    public val payload: KSerializer<P>,
) {
    override fun toString(): String = "Notification($name)"
}

/** A generated enum's wire value. */
public interface WireEnum {
    public val wire: String
}

/**
 * Serializer for generated enums: unknown wire values decode to [unrecognized] instead of failing,
 * so a value added by a newer Hermes cannot break an older Xolo. [unrecognized] is never encoded.
 */
public open class WireEnumSerializer<E>(
    serialName: String,
    values: List<E>,
    private val unrecognized: E,
) : KSerializer<E> where E : Enum<E>, E : WireEnum {
    private val byWire: Map<String, E> = values.filter { it !== unrecognized }.associateBy { it.wire }

    override val descriptor: SerialDescriptor = PrimitiveSerialDescriptor(serialName, PrimitiveKind.STRING)

    override fun deserialize(decoder: Decoder): E = byWire[decoder.decodeString()] ?: unrecognized

    override fun serialize(encoder: Encoder, value: E) {
        require(value !== unrecognized) { "${descriptor.serialName}.${value.name} cannot be sent" }
        encoder.encodeString(value.wire)
    }
}
