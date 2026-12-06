package io.github.azaelcc.xolo.codegen

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** The contract uses something the generator does not support. Fixed in the generator on purpose, never skipped. */
class ContractException(message: String) : RuntimeException(message)

/** One method, server request or notification: a wire name and the schemas of what it carries. */
data class Endpoint(
    val name: String,
    val summary: String,
    val params: JsonObject,
    /** `null` for notifications, which have no answer. */
    val result: JsonObject?,
)

/**
 * The parts of Hermes' `gateway-contract.openrpc.json` that Xolo uses. Hermes extends OpenRPC with
 * `x-canonical-methods`, `x-server-requests` and `x-notifications`; all three share the method shape.
 */
class OpenRpcContract(
    val schemas: Map<String, JsonObject>,
    val methods: List<Endpoint>,
    val canonicalMethods: List<Endpoint>,
    val serverRequests: List<Endpoint>,
    val notifications: List<Endpoint>,
) {
    companion object {
        fun parse(text: String): OpenRpcContract {
            val root = Json.parseToJsonElement(text).jsonObject
            val schemas = root.obj("components").obj("schemas").mapValues { (name, schema) ->
                schema as? JsonObject ?: throw ContractException("schema $name is not an object")
            }
            return OpenRpcContract(
                schemas = schemas,
                methods = root.endpoints("methods", hasResult = true),
                canonicalMethods = root.endpoints("x-canonical-methods", hasResult = true),
                serverRequests = root.endpoints("x-server-requests", hasResult = true),
                notifications = root.endpoints("x-notifications", hasResult = false),
            )
        }

        private fun JsonObject.obj(key: String): JsonObject =
            this[key] as? JsonObject ?: throw ContractException("missing object '$key'")

        private fun JsonObject.endpoints(key: String, hasResult: Boolean): List<Endpoint> {
            val list = this[key] as? JsonArray ?: return emptyList()
            return list.map { element ->
                val entry = element.jsonObject
                val name = entry.getValue("name").jsonPrimitive.content
                val params = entry["params"]?.jsonArray
                    ?: throw ContractException("$key '$name' has no params")
                if (params.size != 1) throw ContractException("$key '$name' has ${params.size} params, expected 1")
                val result = if (hasResult) {
                    entry["result"]?.jsonObject?.obj("schema") ?: throw ContractException("$key '$name' has no result")
                } else {
                    null
                }
                Endpoint(
                    name = name,
                    summary = entry["summary"]?.jsonPrimitive?.content.orEmpty(),
                    params = params.single().jsonObject.obj("schema"),
                    result = result,
                )
            }
        }
    }
}
