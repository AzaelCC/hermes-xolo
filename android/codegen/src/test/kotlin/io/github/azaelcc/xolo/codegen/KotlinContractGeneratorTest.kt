package io.github.azaelcc.xolo.codegen

import java.io.File
import kotlin.test.Test
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

class KotlinContractGeneratorTest {

    private fun contract(schemas: String, methods: String = "[]") = OpenRpcContract.parse(
        """{"openrpc":"1.3.2","methods":$methods,"components":{"schemas":$schemas}}""",
    )

    private fun generate(contract: OpenRpcContract): Map<String, String> =
        KotlinContractGenerator(contract, "test.contract", "test.runtime", "abc123").generate()
            .associate { it.name to it.toString() }

    @Test
    fun `the pinned Hermes contract generates`() {
        val spec = File("../../spec/hermes/gateway-contract.openrpc.json")
        val contract = OpenRpcContract.parse(spec.readText())
        val files = generate(contract)
        assertTrue(files.size > contract.schemas.size, "every schema plus the registries")
        assertContains(files.keys, "GatewayMethods")
        assertContains(files.keys, "GatewayNotifications")
    }

    @Test
    fun `optional properties take the contract default or null, required ones none`() {
        val out = generate(
            contract(
                """{"Thing":{"type":"object","required":["id"],"properties":{
                    "id":{"type":"string"},
                    "count":{"type":"integer","default":3},
                    "note":{"anyOf":[{"type":"string"},{"type":"null"}],"default":null},
                    "tags":{"type":"array","items":{"type":"string"},"default":[]},
                    "nested":{"type":"object","properties":{"x":{"type":"number"}},"default":{"x":1}}
                }}}""",
            ),
        ).getValue("Thing")
        assertContains(out, "public val id: String,")
        assertContains(out, "public val count: Long = 3L,")
        assertContains(out, "public val note: String? = null,")
        assertContains(out, "public val tags: List<String> = emptyList(),")
        // A default Kotlin cannot write as a literal falls back to null, which also keeps it off the wire.
        assertContains(out, "public val nested: ThingNested? = null,")
    }

    @Test
    fun `a string enum gets an UNRECOGNIZED entry and its defaults name the constant`() {
        val files = generate(
            contract(
                """{"Mode":{"type":"string","enum":["fast-lane","slowLane"]},
                    "Run":{"type":"object","properties":{"mode":{"${'$'}ref":"#/components/schemas/Mode","default":"fast-lane"}}}}""",
            ),
        )
        val mode = files.getValue("Mode")
        assertContains(mode, "FAST_LANE(\"fast-lane\")")
        assertContains(mode, "SLOW_LANE(\"slowLane\")")
        assertContains(mode, "UNRECOGNIZED(\"\")")
        assertContains(files.getValue("Run"), "public val mode: Mode = Mode.FAST_LANE,")
    }

    @Test
    fun `mixed unions stay raw JSON instead of guessing a shape`() {
        val out = generate(
            contract(
                """{"Cfg":{"type":"object","required":["value","limit"],"properties":{
                    "value":{"anyOf":[{"type":"boolean"},{"type":"string"},{"type":"null"}]},
                    "limit":{"anyOf":[{"type":"integer"},{"type":"number"}]}
                }}}""",
            ),
        ).getValue("Cfg")
        assertContains(out, "public val `value`: JsonElement?,")
        assertContains(out, "public val limit: Double,")
    }

    @Test
    fun `a discriminated oneOf becomes a sealed interface its variants implement`() {
        val files = generate(
            contract(
                """{"A":{"type":"object","properties":{"type":{"const":"a","type":"string"}}},
                    "B":{"type":"object","required":["n"],"properties":{"type":{"const":"b","type":"string"},"n":{"type":"integer"}}},
                    "Holder":{"type":"object","required":["pick"],"properties":{"pick":{
                      "oneOf":[{"${'$'}ref":"#/components/schemas/A"},{"${'$'}ref":"#/components/schemas/B"}],
                      "discriminator":{"propertyName":"type","mapping":{"a":"#/components/schemas/A","b":"#/components/schemas/B"}}}}}}""",
            ),
        )
        assertContains(files.getValue("HolderPick"), "public sealed interface HolderPick")
        assertContains(files.getValue("B"), ") : HolderPick")
        assertContains(files.getValue("B"), "@EncodeDefault")
    }

    @Test
    fun `registries type every method by its params and result`() {
        val files = generate(
            contract(
                """{"P":{"type":"object","additionalProperties":false},"R":{"type":"object","properties":{"ok":{"type":"boolean"}}}}""",
                """[{"name":"session.do_thing","summary":"Does it.","params":[{"name":"params","schema":{"${'$'}ref":"#/components/schemas/P"}}],
                    "result":{"name":"result","schema":{"${'$'}ref":"#/components/schemas/R"}}}]""",
            ),
        )
        assertContains(files.getValue("P"), "public data object P")
        assertContains(files.getValue("GatewayMethods"), "public val SessionDoThing: RpcMethod<P, R>")
        assertContains(files.getValue("GatewayContractInfo"), "HERMES_COMMIT: String = \"abc123\"")
    }

    @Test
    fun `unsupported JSON Schema fails the build`() {
        val error = assertFailsWith<ContractException> {
            generate(contract("""{"X":{"type":"object","properties":{"y":{"allOf":[{"type":"string"}]}}}}"""))
        }
        assertContains(error.message.orEmpty(), "X.y")
    }

    @Test
    fun `enum values that collide as Kotlin names fail the build`() {
        assertFailsWith<ContractException> {
            generate(contract("""{"E":{"type":"string","enum":["a-b","a_b"]}}"""))
        }
    }

    @Test
    fun `names convert the way the generated code expects`() {
        assertEquals("SessionEventsSince", pascalCase("session.events_since"))
        assertEquals("SessionScoped", pascalCase("_SessionScoped"))
        assertEquals("sessionId", camelCase("session_id"))
        assertEquals("IN_PROGRESS", enumConstantName("inProgress"))
        assertEquals("V_2FA", enumConstantName("2fa"))
        assertEquals("EMPTY", enumConstantName(""))
    }
}
