package io.github.azaelcc.xolo.protocol

import io.github.azaelcc.xolo.protocol.contract.ApprovalKind
import io.github.azaelcc.xolo.protocol.contract.ApprovalRequestParams
import io.github.azaelcc.xolo.protocol.contract.ClientCapabilitiesParams
import io.github.azaelcc.xolo.protocol.contract.ConnectionOperationParams
import io.github.azaelcc.xolo.protocol.contract.GatewayMethods
import io.github.azaelcc.xolo.protocol.contract.GatewayNotifications
import io.github.azaelcc.xolo.protocol.contract.ServerRequests
import io.github.azaelcc.xolo.protocol.contract.SessionOwner
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertSame

class ContractDecodingTest {

    private fun event(json: String): GatewayEvent = GatewayJson.decodeFromString(GatewayEvent.serializer(), json)

    @Test
    fun `an event payload decodes as its notification type`() {
        val event = event(
            """{"type":"message.delta","session_id":"s1","seq":42,
                "payload":{"text":"Hel","turn_id":"t1","segment":0,"offset":0}}""",
        )
        assertSame(GatewayNotifications.MessageDelta, event.notification)
        val delta = event.payloadAs(GatewayNotifications.MessageDelta)!!
        assertEquals("Hel", delta.text)
        assertEquals("t1", delta.turnId)
        assertEquals(42, event.seq)
        assertNull(event.payloadAs(GatewayNotifications.MessageComplete), "another type decodes to null")
    }

    @Test
    fun `fields and enum values from a newer Hermes do not break decoding`() {
        val params = GatewayJson.decodeFromString(
            ApprovalRequestParams.serializer(),
            """{"session_id":"s1","request_id":"q1","kind":"teleport","brand_new_field":{"x":1}}""",
        )
        assertEquals(ApprovalKind.UNRECOGNIZED, params.kind)
        assertEquals("", params.command, "missing optional field takes the contract default")
    }

    @Test
    fun `an unrecognized enum value is never sent`() {
        assertFailsWith<IllegalArgumentException> {
            GatewayJson.encodeToString(ApprovalKind.serializer(), ApprovalKind.UNRECOGNIZED)
        }
    }

    @Test
    fun `optional params left at their default stay off the wire`() {
        val wire = GatewayJson.encodeToString(ClientCapabilitiesParams.serializer(), ClientCapabilitiesParams(serverRequests = true))
        assertEquals("""{"server_requests":true}""", wire)
    }

    @Test
    fun `a discriminated union round-trips with its tag`() {
        val params = ConnectionOperationParams(owner = SessionOwner(sessionId = "s1"), opId = "op1")
        val wire = GatewayJson.encodeToJsonElement(ConnectionOperationParams.serializer(), params).jsonObject
        assertEquals("""{"type":"session","session_id":"s1"}""", wire.getValue("owner").toString())
        val back = GatewayJson.decodeFromJsonElement(ConnectionOperationParams.serializer(), wire)
        assertIs<SessionOwner>(back.owner)
        assertEquals(params, back)
    }

    @Test
    fun `registries find entries by wire name`() {
        assertSame(GatewayMethods.SessionEventsSince, GatewayMethods.byName["session.events.since"])
        assertSame(ServerRequests.Approval, ServerRequests.byName["approval"])
        assertEquals(GatewayNotifications.all.size, GatewayNotifications.byName.size)
    }

    @Test
    fun `gateway ready says whether the heartbeat is supported`() {
        val event = event("""{"type":"gateway.ready","payload":{"skin":{},"change_events":true,"replay_epoch":"e1","heartbeat":true}}""")
        assertEquals(true, event.payloadAs(GatewayNotifications.GatewayReady)!!.heartbeat)
    }

    @Test
    fun `an event type this build does not know has no contract entry`() {
        assertNull(event("""{"type":"from.the.future","payload":{"x":1}}""").notification)
    }
}
